"""
Isolated subprocess runner for Seed-VC 44.1kHz F0 Singing Voice Conversion.
Executed with `cwd = <models_root>/seed_vc/repo` so:
  1. All HuggingFace caches stay on the models drive (`./checkpoints/hf_cache`), never C:.
  2. Zero `sys.modules` collision with ComfyUI custom nodes.
  3. 100% of GPU VRAM is reclaimed by the OS immediately upon exit before MiniMax H3 runs.
"""

import argparse
import os
import sys
import time
import warnings

warnings.simplefilter("ignore")


def _emit(pct: int, msg: str) -> None:
    print(f"H3_COVER_PROGRESS:{pct}:{msg}", flush=True)


def run_seed_vc_singing(
    repo_dir: str,
    source_vocals_wav: str,
    target_voice_wav: str,
    output_wav: str,
    diffusion_steps: int = 30,
    inference_cfg_rate: float = 0.7,
    auto_f0_adjust: bool = True,
    semi_tone_shift: int = 0,
    fp16: bool = True,
) -> None:
    os.chdir(repo_dir)
    if repo_dir not in sys.path:
        sys.path.insert(0, repo_dir)

    ckpt_root = os.path.join(repo_dir, "checkpoints")
    hf_cache = os.path.join(ckpt_root, "hf_cache")
    os.makedirs(hf_cache, exist_ok=True)
    os.environ["HF_HUB_CACHE"] = hf_cache
    # Prefer local cache if already downloaded so runs work even completely offline (no VPN required)
    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
    if (
        os.path.isdir(os.path.join(hf_cache, "models--openai--whisper-small"))
        and os.path.isdir(os.path.join(hf_cache, "models--nvidia--bigvgan_v2_44khz_128band_512x"))
    ):
        os.environ.setdefault("HF_HUB_OFFLINE", "1")
        os.environ.setdefault("TRANSFORMERS_OFFLINE", "1")

    import librosa
    import numpy as np
    import soundfile as sf
    import torch
    import torchaudio
    import types
    import yaml

    # Self-contained pure-PyTorch `dac.nn.quantize.VectorQuantize` shim so Seed-VC needs ZERO
    # `descript-audio-codec` / `descript-audiotools` / `argbind` / `ipython` / `protobuf<3.20` conflicts.
    if "dac.nn.quantize" not in sys.modules:
        import torch.nn as _nn
        import torch.nn.functional as _F
        from einops import rearrange as _rearrange
        from torch.nn.utils import weight_norm as _weight_norm

        class _VectorQuantize(_nn.Module):
            def __init__(self, input_dim: int, codebook_size: int, codebook_dim: int):
                super().__init__()
                self.codebook_size = codebook_size
                self.codebook_dim = codebook_dim
                self.in_proj = _weight_norm(_nn.Conv1d(input_dim, codebook_dim, kernel_size=1))
                self.out_proj = _weight_norm(_nn.Conv1d(codebook_dim, input_dim, kernel_size=1))
                self.codebook = _nn.Embedding(codebook_size, codebook_dim)

            def embed_code(self, embed_id):
                return _F.embedding(embed_id, self.codebook.weight)

            def decode_code(self, embed_id):
                return self.embed_code(embed_id).transpose(1, 2)

            def decode_latents(self, latents):
                encodings = _F.normalize(_rearrange(latents, "b d t -> (b t) d"))
                codebook = _F.normalize(self.codebook.weight)
                dist = (
                    encodings.pow(2).sum(1, keepdim=True)
                    - 2 * encodings @ codebook.t()
                    + codebook.pow(2).sum(1, keepdim=True).t()
                )
                indices = _rearrange((-dist).max(1)[1], "(b t) -> b t", b=latents.size(0))
                return self.decode_code(indices), indices

            def forward(self, z):
                z_e = self.in_proj(z)
                z_q, indices = self.decode_latents(z_e)
                commitment_loss = _F.mse_loss(z_e, z_q.detach(), reduction="none").mean([1, 2])
                codebook_loss = _F.mse_loss(z_q, z_e.detach(), reduction="none").mean([1, 2])
                z_q = self.out_proj(z_e + (z_q - z_e).detach())
                return z_q, commitment_loss, codebook_loss, indices, z_e

        _dac_mod = types.ModuleType("dac")
        _dac_nn_mod = types.ModuleType("dac.nn")
        _dac_q_mod = types.ModuleType("dac.nn.quantize")
        _dac_q_mod.VectorQuantize = _VectorQuantize
        _dac_nn_mod.quantize = _dac_q_mod
        _dac_mod.nn = _dac_nn_mod
        sys.modules["dac"] = _dac_mod
        sys.modules["dac.nn"] = _dac_nn_mod
        sys.modules["dac.nn.quantize"] = _dac_q_mod

    from huggingface_hub import hf_hub_download
    from modules.audio import mel_spectrogram
    from modules.bigvgan import bigvgan
    from modules.campplus.DTDNN import CAMPPlus
    from modules.commons import build_model, load_checkpoint, recursive_munch
    from modules.rmvpe import RMVPE
    from transformers import AutoFeatureExtractor, WhisperModel

    def _cached_download(repo_id: str, filename: str, cache_dir: str) -> str:
        try:
            return hf_hub_download(repo_id=repo_id, filename=filename, cache_dir=cache_dir, local_files_only=True)
        except Exception:
            return hf_hub_download(repo_id=repo_id, filename=filename, cache_dir=cache_dir)

    device = torch.device("cuda" if torch.cuda.is_available() else "cpu")
    _emit(35, f"加载 Seed-VC 44kHz 歌唱模型 ({device.type.upper()})...")

    dit_ckpt = _cached_download(
        "Plachta/Seed-VC",
        "DiT_seed_v2_uvit_whisper_base_f0_44k_bigvgan_pruned_ft_ema_v2.pth",
        ckpt_root,
    )
    dit_cfg = _cached_download(
        "Plachta/Seed-VC",
        "config_dit_mel_seed_uvit_whisper_base_f0_44k.yml",
        ckpt_root,
    )
    rmvpe_path = _cached_download("lj1995/VoiceConversionWebUI", "rmvpe.pt", ckpt_root)
    campplus_path = _cached_download("funasr/campplus", "campplus_cn_common.bin", ckpt_root)

    with open(dit_cfg, "r", encoding="utf-8") as f:
        config = yaml.safe_load(f)

    model_params = recursive_munch(config["model_params"])
    model_params.dit_type = "DiT"
    sr = int(config["preprocess_params"]["sr"])
    hop_length = int(config["preprocess_params"]["spect_params"]["hop_length"])

    model = build_model(model_params, stage="DiT")
    model, _, _, _ = load_checkpoint(
        model, None, dit_ckpt, load_only_params=True, ignore_modules=[], is_distributed=False
    )
    for k in model:
        model[k].eval().to(device)
    model.cfm.estimator.setup_caches(max_batch_size=1, max_seq_length=8192)

    campplus_model = CAMPPlus(feat_dim=80, embedding_size=192)
    campplus_model.load_state_dict(torch.load(campplus_path, map_location="cpu", weights_only=False))
    campplus_model.eval().to(device)

    f0_extractor = RMVPE(rmvpe_path, is_half=False, device=device)

    bigvgan_name = model_params.vocoder.name
    bv_cfg_path = _cached_download(bigvgan_name, "config.json", hf_cache)
    bv_gen_path = _cached_download(bigvgan_name, "bigvgan_generator.pt", hf_cache)
    bv_h = bigvgan.load_hparams_from_json(bv_cfg_path)
    vocoder_fn = bigvgan.BigVGAN(bv_h, use_cuda_kernel=False)
    bv_ckpt = torch.load(bv_gen_path, map_location="cpu", weights_only=False)
    try:
        vocoder_fn.load_state_dict(bv_ckpt["generator"])
        vocoder_fn.remove_weight_norm()
    except RuntimeError:
        vocoder_fn.remove_weight_norm()
        vocoder_fn.load_state_dict(bv_ckpt["generator"])
    vocoder_fn = vocoder_fn.eval().to(device)

    whisper_name = model_params.speech_tokenizer.name
    try:
        whisper_model = WhisperModel.from_pretrained(
            whisper_name,
            torch_dtype=torch.float16 if device.type == "cuda" else torch.float32,
            local_files_only=True,
        ).to(device)
        whisper_fe = AutoFeatureExtractor.from_pretrained(whisper_name, local_files_only=True)
    except Exception:
        whisper_model = WhisperModel.from_pretrained(
            whisper_name,
            torch_dtype=torch.float16 if device.type == "cuda" else torch.float32,
        ).to(device)
        whisper_fe = AutoFeatureExtractor.from_pretrained(whisper_name)
    del whisper_model.decoder

    def semantic_fn(waves_16k: torch.Tensor) -> torch.Tensor:
        ori_inputs = whisper_fe(
            [waves_16k.squeeze(0).cpu().numpy()],
            return_tensors="pt",
            return_attention_mask=True,
            sampling_rate=16000,
        )
        ori_feat = whisper_model._mask_input_features(
            ori_inputs.input_features, attention_mask=ori_inputs.attention_mask
        ).to(device)
        with torch.no_grad():
            ori_out = whisper_model.encoder(
                ori_feat.to(whisper_model.encoder.dtype),
                head_mask=None,
                output_attentions=False,
                output_hidden_states=False,
                return_dict=True,
            )
        s_ori = ori_out.last_hidden_state.to(torch.float32)
        return s_ori[:, : waves_16k.size(-1) // 320 + 1]

    fmax_raw = config["preprocess_params"]["spect_params"].get("fmax", "None")
    mel_fn_args = {
        "n_fft": int(config["preprocess_params"]["spect_params"]["n_fft"]),
        "win_size": int(config["preprocess_params"]["spect_params"]["win_length"]),
        "hop_size": hop_length,
        "num_mels": int(config["preprocess_params"]["spect_params"]["n_mels"]),
        "sampling_rate": sr,
        "fmin": int(config["preprocess_params"]["spect_params"].get("fmin", 0)),
        "fmax": None if str(fmax_raw) == "None" else int(fmax_raw),
        "center": False,
    }
    to_mel = lambda x: mel_spectrogram(x, **mel_fn_args)

    _emit(50, "提取原唱音高曲线 (RMVPE) 与目标声线特征...")
    t0 = time.time()
    src_np, _ = librosa.load(source_vocals_wav, sr=sr, mono=True)
    ref_np, _ = librosa.load(target_voice_wav, sr=sr, mono=True)
    # Trim leading/trailing silence on target reference and cap to <=20s for fast context window
    ref_trimmed, _ = librosa.effects.trim(ref_np, top_db=35)
    if len(ref_trimmed) >= sr:
        ref_np = ref_trimmed
    ref_np = ref_np[: sr * 20]

    with torch.no_grad():
        source_audio = torch.tensor(src_np, dtype=torch.float32, device=device).unsqueeze(0)
        ref_audio = torch.tensor(ref_np, dtype=torch.float32, device=device).unsqueeze(0)

        converted_16k = torchaudio.functional.resample(source_audio, sr, 16000)
        if converted_16k.size(-1) <= 16000 * 30:
            S_alt = semantic_fn(converted_16k)
        else:
            ov_sec = 5
            s_list = []
            buf = None
            pos = 0
            while pos < converted_16k.size(-1):
                if buf is None:
                    chunk = converted_16k[:, pos : pos + 16000 * 30]
                else:
                    chunk = torch.cat([buf, converted_16k[:, pos : pos + 16000 * (30 - ov_sec)]], dim=-1)
                s_c = semantic_fn(chunk)
                s_list.append(s_c if pos == 0 else s_c[:, 50 * ov_sec :])
                buf = chunk[:, -16000 * ov_sec :]
                pos += 30 * 16000 if pos == 0 else max(1, chunk.size(-1) - 16000 * ov_sec)
            S_alt = torch.cat(s_list, dim=1)

        ori_16k = torchaudio.functional.resample(ref_audio, sr, 16000)
        S_ori = semantic_fn(ori_16k)

        mel = to_mel(source_audio.float())
        mel2 = to_mel(ref_audio.float())
        target_lengths = torch.LongTensor([mel.size(2)]).to(device)
        target2_lengths = torch.LongTensor([mel2.size(2)]).to(device)

        feat2 = torchaudio.compliance.kaldi.fbank(ori_16k, num_mel_bins=80, dither=0, sample_frequency=16000)
        feat2 = feat2 - feat2.mean(dim=0, keepdim=True)
        style2 = campplus_model(feat2.unsqueeze(0))

        # RMVPE F0 pitch tracking (locks singing pitch & vibrato accurately!)
        f0_ori_np = f0_extractor.infer_from_audio(ori_16k[0], thred=0.03)
        f0_alt_np = f0_extractor.infer_from_audio(converted_16k[0], thred=0.03)
        F0_ori = torch.from_numpy(f0_ori_np).to(device)[None]
        F0_alt = torch.from_numpy(f0_alt_np).to(device)[None]

        log_f0_alt = torch.log(F0_alt + 1e-5)
        shifted_log_f0_alt = log_f0_alt.clone()
        voiced_ori = F0_ori[F0_ori > 1]
        voiced_alt = F0_alt[F0_alt > 1]
        if auto_f0_adjust and voiced_ori.numel() > 4 and voiced_alt.numel() > 4:
            med_ori = torch.median(torch.log(voiced_ori + 1e-5))
            med_alt = torch.median(torch.log(voiced_alt + 1e-5))
            # Snap auto shift to nearest octave/safe musical range (-12..+12 semitones) so harmony stays in-key!
            diff_semitones = float((med_ori - med_alt).item() * 12.0 / np.log(2.0))
            if abs(diff_semitones) >= 7.0:
                octave_shift = 12 if diff_semitones > 0 else -12
                shifted_log_f0_alt[F0_alt > 1] = log_f0_alt[F0_alt > 1] + (octave_shift * np.log(2.0) / 12.0)
        shifted_f0_alt = torch.exp(shifted_log_f0_alt)
        if semi_tone_shift != 0:
            factor = 2.0 ** (float(semi_tone_shift) / 12.0)
            shifted_f0_alt[F0_alt > 1] = shifted_f0_alt[F0_alt > 1] * factor

        cond, _, _, _, _ = model.length_regulator(S_alt, ylens=target_lengths, n_quantizers=3, f0=shifted_f0_alt)
        prompt_cond, _, _, _, _ = model.length_regulator(S_ori, ylens=target2_lengths, n_quantizers=3, f0=F0_ori)

        max_ctx_win = (sr // hop_length) * 30
        max_src_win = max(64, max_ctx_win - mel2.size(2))
        ov_frames = 16
        ov_wave_len = ov_frames * hop_length

        def _crossfade(c1: np.ndarray, c2: np.ndarray, ov: int) -> np.ndarray:
            ov = min(ov, len(c1), len(c2))
            if ov <= 0:
                return c2
            fo = np.cos(np.linspace(0, np.pi / 2, ov)) ** 2
            fi = np.cos(np.linspace(np.pi / 2, 0, ov)) ** 2
            out = c2.copy()
            out[:ov] = out[:ov] * fi + c1[-ov:] * fo
            return out

        processed = 0
        total_frames = cond.size(1)
        chunks = []
        prev_chunk = None
        chunk_idx = 0
        est_chunks = max(1, int(np.ceil(total_frames / max(1, max_src_win - ov_frames))))

        while processed < total_frames:
            chunk_idx += 1
            pct = min(84, 55 + int(28 * (chunk_idx / est_chunks)))
            _emit(pct, f"Seed-VC 正在渲染锁音准翻唱人声 ({chunk_idx}/{est_chunks} 段 · {diffusion_steps}步)...")
            chunk_cond = cond[:, processed : processed + max_src_win]
            is_last = processed + max_src_win >= total_frames
            cat_cond = torch.cat([prompt_cond, chunk_cond], dim=1)
            use_amp = fp16 and device.type == "cuda"
            with torch.autocast(device_type=device.type, dtype=torch.float16 if use_amp else torch.float32):
                vc_target = model.cfm.inference(
                    cat_cond,
                    torch.LongTensor([cat_cond.size(1)]).to(device),
                    mel2,
                    style2,
                    None,
                    int(diffusion_steps),
                    inference_cfg_rate=float(inference_cfg_rate),
                )
                vc_target = vc_target[:, :, mel2.size(-1) :]
            vc_wave = vocoder_fn(vc_target.float()).squeeze()
            if vc_wave.ndim == 1:
                vc_wave = vc_wave[None, :]
            wave_np = vc_wave[0].detach().cpu().numpy()

            if processed == 0:
                if is_last:
                    chunks.append(wave_np)
                    break
                chunks.append(wave_np[:-ov_wave_len])
                prev_chunk = wave_np[-ov_wave_len:]
                processed += max(1, vc_target.size(2) - ov_frames)
            elif is_last:
                chunks.append(_crossfade(prev_chunk, wave_np, ov_wave_len))
                break
            else:
                chunks.append(_crossfade(prev_chunk, wave_np[:-ov_wave_len], ov_wave_len))
                prev_chunk = wave_np[-ov_wave_len:]
                processed += max(1, vc_target.size(2) - ov_frames)

        full_wave = np.concatenate(chunks).astype(np.float32)

    os.makedirs(os.path.dirname(os.path.abspath(output_wav)), exist_ok=True)
    sf.write(output_wav, full_wave, sr, subtype="PCM_16")
    _emit(88, f"Seed-VC 声线转换完成 ({time.time() - t0:.1f}s)")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--repo-dir", required=True)
    p.add_argument("--source", required=True)
    p.add_argument("--target", required=True)
    p.add_argument("--output", required=True)
    p.add_argument("--steps", type=int, default=30)
    p.add_argument("--cfg", type=float, default=0.7)
    p.add_argument("--auto-f0", type=int, default=1)
    p.add_argument("--pitch-shift", type=int, default=0)
    p.add_argument("--fp16", type=int, default=1)
    args = p.parse_args()
    run_seed_vc_singing(
        repo_dir=args.repo_dir,
        source_vocals_wav=args.source,
        target_voice_wav=args.target,
        output_wav=args.output,
        diffusion_steps=args.steps,
        inference_cfg_rate=args.cfg,
        auto_f0_adjust=bool(args.auto_f0),
        semi_tone_shift=args.pitch_shift,
        fp16=bool(args.fp16),
    )


if __name__ == "__main__":
    main()
