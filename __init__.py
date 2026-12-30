"""Formless Studio — Unified Image, Outpaint, VOSR 2.0, Annotation & MiniMax H3 OmniDirector Suite."""
import os
import torch
from .color import kept_color
from .pixels import double_image
from .tiles import split,join
from .lock import Protection,paste_original
from .tint import remove
from .canvas import prepare,read_picture
from .mask_crop import analyze_mask,crop_by_mask,outpaint_smart_crop,restore_by_seam
from .save_image import FORMAT_OPTIONS as SAVE_FORMAT_OPTIONS,save_optimal_images,register_save_routes
from .image_compare import prepare_compare_previews
from .vosr2 import list_vosr2_models,run_vosr2_upscale
from .lora_stack import apply_lora_stack,register_lora_routes
from .video_to_mp3 import BITRATE_OPTIONS as VIDEO_MP3_BITRATES,convert_video_to_mp3,register_video_mp3_routes
from .video_trim import TRIM_MODE_OPTIONS as VIDEO_TRIM_MODES,trim_video_clip,register_video_trim_routes
from .video_merge import (
    MERGE_MODE_OPTIONS as VIDEO_MERGE_MODES,
    SCALE_MODE_OPTIONS as VIDEO_MERGE_SCALE_MODES,
    TRANSITION_OPTIONS as VIDEO_MERGE_TRANSITIONS,
    merge_video_clips,
    register_video_merge_routes,
)
from .video_compare import ANY_VIDEO,prepare_video_compare,register_video_compare_routes
from .batch_image import (
    RUN_MODES as BATCH_IMG_RUN_MODES,
    SORT_OPTIONS as BATCH_IMG_SORT_OPTIONS,
    NAME_MODES as BATCH_IMG_NAME_MODES,
    CONFLICT_MODES as BATCH_IMG_CONFLICT_MODES,
    compute_batch_load_signature,
    load_batch_images,
    save_batch_images,
    register_batch_image_routes,
)
from .omni_director import (
    NODE_CLASS_MAPPINGS as _OMNI_CLASSES,
    NODE_DISPLAY_NAME_MAPPINGS as _OMNI_DISPLAY_NAMES,
    register_routes as _register_omni_routes,
)

CAT_IO='Formless Studio/输入输出'
CAT_UPSCALE='Formless Studio/超分放大'
CAT_TILING='Formless Studio/分块处理'
CAT_MASK='Formless Studio/遮罩'
CAT_EDIT='Formless Studio/编辑修复'
CAT_UTIL='Formless Studio/实用工具'
CAT_MODEL='Formless Studio/模型'
CAT_OMNI='Formless Studio/H3 导演工作台'
_PKG_MODULE='custom_nodes.Formless Studio'

class _OwnModule(type):
    # Prevent misbehaving packs (e.g. ComfyUI-Workflow-Encrypt re-exporting global NODE_CLASS_MAPPINGS)
    # from hijacking RELATIVE_PYTHON_MODULE on Formless Studio nodes during startup.
    def __setattr__(cls,key,value):
        if key=='RELATIVE_PYTHON_MODULE' and value!=_PKG_MODULE:return
        super().__setattr__(key,value)

class _FormlessNode(metaclass=_OwnModule):
    RELATIVE_PYTHON_MODULE=_PKG_MODULE

def _brand_omni_node(cls):
    return type(cls.__name__,(_FormlessNode,cls),{'CATEGORY':CAT_OMNI,'RELATIVE_PYTHON_MODULE':_PKG_MODULE})

def field(typ,default,**options):return (typ,{'default':default,**options})

class Canvas(_FormlessNode):
    CATEGORY=CAT_IO;FUNCTION='run';RETURN_TYPES=('IMAGE','MASK');RETURN_NAMES=('图像','遮罩')
    @classmethod
    def INPUT_TYPES(cls):
        import os,folder_paths
        files=folder_paths.filter_files_content_types([f for f in os.listdir(folder_paths.get_input_directory()) if os.path.isfile(os.path.join(folder_paths.get_input_directory(),f))],['image'])
        return {'required':{'image':(sorted(files) or [''],{'image_upload':True}),'rotation':field('FLOAT',0.,min=-180,max=180,step=.1),'aspect':(['自由','原图比例','1:1','2:3','3:2','3:4','4:3','9:16','16:9','9:21','21:9'],),'x':field('INT',0,min=0,max=65536),'y':field('INT',0,min=0,max=65536),'width':field('INT',0,min=0,max=65536),'height':field('INT',0,min=0,max=65536),'left':field('INT',0,min=0,max=65536),'top':field('INT',0,min=0,max=65536),'right':field('INT',0,min=0,max=65536),'bottom':field('INT',0,min=0,max=65536),'feather':field('INT',24,min=0,max=4096),'multiple':field('INT',1,min=1,max=4096),'fill':field('STRING','#808080'),'scale':field('BOOLEAN',True),'megapixels':field('FLOAT',16.,min=.01,max=128,step=.01),'method':(['兰索斯','双三次','双线性','区域','最近邻'],),'steps':field('INT',32,min=1,max=256),'keep_picture':field('BOOLEAN',False)}}
    def run(self,image='',pixels=None,**kwargs):
        if pixels is None:
            import folder_paths
            path=folder_paths.get_annotated_filepath(image)
            pixels,alpha=read_picture(path)
            if kwargs.get('mask') is None:kwargs['mask']=alpha
        kwargs['aspect']={'自由':'free','原图比例':'source'}.get(kwargs.get('aspect'),kwargs.get('aspect','free'))
        kwargs['method']={'兰索斯':'lanczos','双三次':'bicubic','双线性':'bilinear','区域':'area','最近邻':'nearest-exact'}.get(kwargs.get('method'),kwargs.get('method','lanczos'))
        return prepare(pixels,**kwargs)
    @classmethod
    def IS_CHANGED(cls,image='',**kwargs):
        import hashlib,folder_paths
        try:
            digest=hashlib.sha256()
            with open(folder_paths.get_annotated_filepath(image),'rb') as f:
                for chunk in iter(lambda:f.read(1024*1024),b''):digest.update(chunk)
            return digest.hexdigest()
        except (OSError,ValueError):return float('nan')
    @classmethod
    def VALIDATE_INPUTS(cls,image):
        import folder_paths
        if not image or not folder_paths.exists_annotated_filepath(image):
            return f'Invalid image file: {image}'
        return True

class FloatScale(_FormlessNode):
    CATEGORY=CAT_UPSCALE;FUNCTION='run';RETURN_TYPES=('IMAGE',);RETURN_NAMES=('图像',)
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'image':('IMAGE',),'factor':field('FLOAT',2.,min=.01,max=16,step=.01),'multiple':field('INT',16,min=1,max=256)}}
    def run(self,image,factor,multiple):return (double_image(image,factor,multiple),)

class KeepTone(_FormlessNode):
    CATEGORY=CAT_EDIT;FUNCTION='run';RETURN_TYPES=('IMAGE',);RETURN_NAMES=('图像',)
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'image':('IMAGE',),'strength':field('FLOAT',1.,min=0,max=1,step=.01)},'optional':{'reference':('IMAGE',),'mask':('MASK',),'invert':field('BOOLEAN',False)}}
    def run(self,image,strength,reference=None,mask=None,invert=False):
        if reference is None:raise ValueError('保色校正需要连接编辑前的原始参考图。')
        return (kept_color(image,reference,strength,mask,invert),)

class EditProtect(_FormlessNode):
    CATEGORY=CAT_EDIT;FUNCTION='run';RETURN_TYPES=('MODEL','H3_PROTECTION');RETURN_NAMES=('模型','保护记录')
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'model':('MODEL',),'vae':('VAE',),'image':('IMAGE',),'mode':(['自动','始终','关闭'],),'tolerance':field('FLOAT',1.,min=.25,max=4,step=.05)},'optional':{'mask':('MASK',)}}
    def run(self,model,vae,image,mode,tolerance,mask=None):
        mode={'自动':'auto','始终':'always','关闭':'off'}.get(mode,mode)
        state=Protection(mode,tolerance);source=image[:1,...,:3]
        state.source=source.detach().float().cpu()
        if mask is not None:state.user_mask=mask.detach().float().cpu()
        if mode=='off':state.status='off';return model,state
        latent=vae.encode(source);result=model.clone()
        state.latent=result.model.process_latent_in(latent).detach().float().cpu()
        result.set_model_sampler_post_cfg_function(state.hook)
        return result,state

class Restore(_FormlessNode):
    CATEGORY=CAT_EDIT;FUNCTION='run';RETURN_TYPES=('IMAGE','MASK','STRING');RETURN_NAMES=('图像','编辑遮罩','报告')
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'image':('IMAGE',),'protection':('H3_PROTECTION',),'feather':field('INT',16,min=0,max=256),'remove_tint':field('BOOLEAN',True)}}
    def run(self,image,protection,feather,remove_tint):
        if not isinstance(protection,Protection):raise ValueError('请连接编辑保护节点的保护记录。')
        report=protection.report()
        if remove_tint and protection.source is not None:
            image,tint=remove(image,protection.source)
            if tint is not None:report+=f' 已去除全图偏色（Lab：{tint[0]:+.1f}, {tint[1]:+.1f}, {tint[2]:+.1f}）。'
        m=protection.full_mask(*image.shape[1:3])
        if m is None or protection.source is None:return image,torch.ones(tuple(image.shape[:3])),report
        out,mask=paste_original(image,protection.source,m,int(feather))
        return out,mask,report

class TileSplit(_FormlessNode):
    CATEGORY=CAT_TILING;FUNCTION='run';RETURN_TYPES=('IMAGE','H3_TILE_PLAN');RETURN_NAMES=('分块图像','分块记录');OUTPUT_IS_LIST=(True,False)
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'image':('IMAGE',),'megapixels':field('FLOAT',0.,min=0,max=128,step=.05),'tile_megapixels':field('FLOAT',4.,min=.25,max=16,step=.05),'overlap':field('INT',128,min=0,max=1024,step=8),'multiple':field('INT',32,min=1,max=256),'max_growth':field('FLOAT',8.,min=1,max=64,step=.5)}}
    def run(self,image,megapixels,tile_megapixels,overlap,multiple,max_growth):return split(image,megapixels,tile_megapixels,overlap,multiple,max_growth)

class TileJoin(_FormlessNode):
    CATEGORY=CAT_TILING;FUNCTION='run';RETURN_TYPES=('IMAGE',);RETURN_NAMES=('图像',);INPUT_IS_LIST=True;OUTPUT_IS_LIST=(True,)
    @classmethod
    def INPUT_TYPES(cls):return {'required':{'tiles':('IMAGE',),'plan':('H3_TILE_PLAN',),'keep_colors':field('FLOAT',1.,min=0,max=1,step=.05)}}
    def run(self,tiles,plan,keep_colors):
        records=plan if isinstance(plan,(tuple,list)) else [plan]
        amount=keep_colors[0] if isinstance(keep_colors,(tuple,list)) else keep_colors
        offset=0;results=[]
        if len(records)==1:return ([join(tiles,records[0],float(amount))],)
        for record in records:
            n=len(record['geometry']['boxes']);results.append(join(tiles[offset:offset+n],record,float(amount)));offset+=n
        if offset!=len(tiles):raise ValueError('多图批次的分块数量不匹配。')
        return (results,)

class MaskAnalyze(_FormlessNode):
    CATEGORY=CAT_MASK;FUNCTION='run'
    RETURN_TYPES=('MASK','INT','INT','INT','INT','INT','INT')
    RETURN_NAMES=('遮罩','画布宽','画布高','遮罩宽','遮罩高','遮罩中心X','遮罩中心Y')
    @classmethod
    def INPUT_TYPES(cls):
        return {'required':{'mask':('MASK',),'expand_top':field('INT',0,min=-90,max=1000,step=1),'expand_bottom':field('INT',0,min=-90,max=1000,step=1),'expand_left':field('INT',0,min=-90,max=1000,step=1),'expand_right':field('INT',0,min=-90,max=1000,step=1)}}
    def run(self,mask,expand_top,expand_bottom,expand_left,expand_right):
        return analyze_mask(mask,expand_top,expand_bottom,expand_left,expand_right)

class MaskCrop(_FormlessNode):
    CATEGORY=CAT_MASK;FUNCTION='run'
    RETURN_TYPES=('H3_MASK_SEAM','IMAGE','MASK')
    RETURN_NAMES=('接缝','裁剪图像','裁剪遮罩')
    @classmethod
    def INPUT_TYPES(cls):
        return {'required':{'image':('IMAGE',),'mask':('MASK',),'fill_holes':field('BOOLEAN',False),'expand_top':field('FLOAT',1.4,min=1.,max=100.,step=.1),'expand_bottom':field('FLOAT',1.4,min=1.,max=100.,step=.1),'expand_left':field('FLOAT',1.4,min=1.,max=100.,step=.1),'expand_right':field('FLOAT',1.4,min=1.,max=100.,step=.1),'size_mode':(['原像素','原像素1:1','自定义宽高'],),'custom_width':field('INT',1024,min=0,max=8192,step=1),'custom_height':field('INT',1024,min=0,max=8192,step=1),'multiple':field('INT',8,min=0,max=256,step=1)}}
    def run(self,image,mask,fill_holes,expand_top,expand_bottom,expand_left,expand_right,size_mode,custom_width,custom_height,multiple):
        return crop_by_mask(image,mask,fill_holes,expand_top,expand_bottom,expand_left,expand_right,size_mode,custom_width,custom_height,multiple)

class MaskRestore(_FormlessNode):
    CATEGORY=CAT_MASK;FUNCTION='run'
    RETURN_TYPES=('IMAGE',)
    RETURN_NAMES=('图像',)
    @classmethod
    def INPUT_TYPES(cls):
        return {'required':{'seam':('H3_MASK_SEAM',),'cropped_image':('IMAGE',),'expand_percent':field('INT',5,min=0,max=30,step=1),'feather_percent':field('INT',5,min=0,max=30,step=1)},'optional':{'cropped_mask':('MASK',),'background_image':('IMAGE',),'color_strength':field('FLOAT',1.,min=0.,max=1.,step=.05)}}
    def run(self,seam,cropped_image,expand_percent,feather_percent,cropped_mask=None,background_image=None,color_strength=1.):
        return restore_by_seam(seam,cropped_image,expand_percent,feather_percent,cropped_mask,background_image,color_strength)

class OutpaintSmartCrop(_FormlessNode):
    CATEGORY=CAT_MASK;FUNCTION='run'
    RETURN_TYPES=('H3_MASK_SEAM','IMAGE','MASK')
    RETURN_NAMES=('接缝','采样图像','采样遮罩')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'image':('IMAGE',),
                'mask':('MASK',),
                'max_size':field('INT',2048,min=1024,max=4096,step=64,tooltip='最大采样长边（越大细节越丰富，速度越慢；推荐 1536~2048）'),
                'min_size':field('INT',1024,min=512,max=2048,step=64,tooltip='最小采样长边（保证小图或窄扩边区域仍有充足分辨率）'),
                'context_ratio':field('FLOAT',.67,min=.1,max=2.,step=.05,tooltip='自动保留的原图上下文比例（默认 0.67 约 2/3，让模型看到充足构图与光线参考）'),
                'multiple':field('INT',32,min=1,max=128,step=1,tooltip='采样尺寸对齐倍数（Qwen 2.1 / H3 推荐 32，避免二次缩放）'),
            }
        }
    def run(self,image,mask,max_size=2048,min_size=1024,context_ratio=.67,multiple=32):
        return outpaint_smart_crop(image,mask,max_size,min_size,context_ratio,multiple)

class SaveOptimalImage(_FormlessNode):
    CATEGORY=CAT_IO;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('IMAGE','STRING')
    RETURN_NAMES=('图像','保存路径')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'images':('IMAGE',),
                'save_path':field('STRING','',tooltip='留空则保存到 ComfyUI 默认 output 目录；支持绝对路径（如 D:\\Output）或相对路径，支持 %date:yyyy-MM-dd%'),
                'filename_prefix':field('STRING','Formless',tooltip='文件名前缀，支持 %date:yyyy-MM-dd%、%batch_num% 等占位符'),
                'format':(SAVE_FORMAT_OPTIONS,{'default':SAVE_FORMAT_OPTIONS[0],'tooltip':'自动无损会同时对比 WebP 无损与 PNG 极限压缩，自动保存体积最小者；自动高画质会对比 WebP 95 与 JPG 95(4:4:4) 选最小体积'}),
                'save_metadata':field('BOOLEAN',True,tooltip='嵌入 ComfyUI 工作流元数据（拖回画布可还原工作流）；关闭可进一步减小体积'),
            },
            'hidden':{'prompt':'PROMPT','extra_pnginfo':'EXTRA_PNGINFO','unique_id':'UNIQUE_ID'},
        }
    def run(self,images,save_path='',filename_prefix='Formless',format=SAVE_FORMAT_OPTIONS[0],save_metadata=True,prompt=None,extra_pnginfo=None,unique_id=None):
        return save_optimal_images(images,save_path,filename_prefix,format,save_metadata,prompt,extra_pnginfo,unique_id)

class ImageCompare(_FormlessNode):
    CATEGORY=CAT_IO;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('IMAGE',)
    RETURN_NAMES=('图像',)
    @classmethod
    def INPUT_TYPES(cls):
        return {'required':{'image_a':('IMAGE',)},'optional':{'image_b':('IMAGE',)}}
    def run(self,image_a,image_b=None):
        return prepare_compare_previews(image_a,image_b)

class VOSR2Upscale(_FormlessNode):
    CATEGORY=CAT_UPSCALE;FUNCTION='run'
    RETURN_TYPES=('IMAGE',)
    RETURN_NAMES=('图像',)
    @classmethod
    def INPUT_TYPES(cls):
        models=list_vosr2_models()
        return {
            'required':{
                'image':('IMAGE',),
                'model':(models,{'default':models[0],'tooltip':'自动读取本地与共享模型目录下的 vosr2 模型包（支持 extra_model_paths.yaml 与启动器共享目录）'}),
                'upscale':field('INT',4,min=1,max=16,step=1,tooltip='输出放大倍率（1 为原尺寸修复，2~4 为常用超分倍率）'),
                'seed':field('INT',42,min=0,max=0xffffffffffffffff,tooltip='初始潜变量噪声随机种子'),
                'speed_mode':(['极速（推荐）','平衡','精确（原版精度）'],{'default':'极速（推荐）','tooltip':'极速：SageAttention + 18层DINO + 分块批处理 + VAE编解码BF16 AMP；平衡：VAE解码用FP32；精确：VAE编解码全FP32'}),
                'dtype':(['auto','bf16','fp16'],{'default':'auto','tooltip':'DiT 与 DINOv2 计算精度（auto 在新显卡优先 bf16）'}),
                'color_alignment':(['wavelet','adain','none'],{'default':'wavelet','tooltip':'超分后色彩对齐算法（GPU 加速执行）'}),
                'tile_size':field('INT',512,min=0,max=4096,step=64,tooltip='DiT 分块尺寸（VOSR 2.0 原生 512 训练，建议保持 512；0 为整图不分块）'),
                'tile_overlap':field('INT',64,min=0,max=512,step=8,tooltip='DiT 分块重叠像素'),
                'vae_tile_size':field('INT',1024,min=0,max=8192,step=64,tooltip='VAE 分块尺寸（建议 1024 防爆显存；0 为整图编解码）'),
                'vae_tile_overlap':field('INT',128,min=0,max=512,step=8,tooltip='VAE 分块重叠像素'),
            },
            'optional':{
                'memory_policy':(['自动','常驻显存','分阶段省显存'],{'default':'自动','tooltip':'自动按剩余显存选择三模型常驻 GPU（零换载）或分阶段省显存模式'}),
                'tile_batch':field('INT',0,min=0,max=32,step=1,tooltip='DiT 并行分块批大小（0 为按显存自动调优，OOM 时自动减半重试）'),
                'torch_compile':field('BOOLEAN',False,tooltip='可选启用 torch.compile 编译 DiT（需 Triton，首次编译较慢，失败自动回退）'),
                'temporal_cache':field('BOOLEAN',False,tooltip='视频帧批处理时复用相邻相似帧的 DINO 特征，进一步提速'),
            },
        }
    def run(self,image,model,upscale,seed,speed_mode,dtype,color_alignment,tile_size,tile_overlap,vae_tile_size,vae_tile_overlap,memory_policy='自动',tile_batch=0,torch_compile=False,temporal_cache=False):
        return (run_vosr2_upscale(
            image=image,
            model=model,
            upscale=upscale,
            seed=seed,
            speed_mode=speed_mode,
            dtype=dtype,
            color_alignment=color_alignment,
            tile_size=tile_size,
            tile_overlap=tile_overlap,
            vae_tile_size=vae_tile_size,
            vae_tile_overlap=vae_tile_overlap,
            memory_policy=memory_policy,
            tile_batch=tile_batch,
            torch_compile=torch_compile,
            temporal_cache=temporal_cache,
        ),)

class WorkflowNote(_FormlessNode):
    CATEGORY=CAT_UTIL;FUNCTION='run'
    RETURN_TYPES=();RETURN_NAMES=()
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'title':field('STRING','工作流标注',multiline=False,tooltip='标注卡片标题（同时同步到节点标题栏）'),
                'content':field('STRING','双击此处编辑标注内容...\n\n# 使用步骤\n- 节点①：**上传参考图**并设置基础参数\n- 节点②：点击运行即可自动生成',multiline=True,tooltip='支持 # 标题、**重点加粗**、`标签`、- 列表、> 提示块与 ①②③ 步骤自动高亮'),
                'font_size':field('INT',20,min=14,max=48,step=2,tooltip='正文字号大小（默认 20px，画布缩小时依然清晰易读）'),
                'accent':(['翡翠青','琥珀金','电光蓝','珊瑚红','极光紫'],{'default':'翡翠青','tooltip':'卡片主题强调色'}),
            }
        }
    def run(self,title='',content='',font_size=20,accent='翡翠青'):
        return ()

class LoraStackLoader(_FormlessNode):
    CATEGORY=CAT_MODEL;FUNCTION='run'
    RETURN_TYPES=('MODEL','CLIP');RETURN_NAMES=('模型','CLIP')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'model':('MODEL',),
                'lora_stack_json':field('STRING','[]',multiline=False,tooltip='多 LoRA 堆栈配置（由面板自动维护，支持任意数量增删与独立开关）'),
            },
            'optional':{
                'clip':('CLIP',),
            },
        }
    def run(self,model,lora_stack_json='[]',clip=None):
        return apply_lora_stack(model,lora_stack_json,clip)

class VideoToMP3(_FormlessNode):
    CATEGORY=CAT_UTIL;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('AUDIO','STRING');RETURN_NAMES=('音频','MP3路径')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'video_path':field('STRING','',multiline=False,tooltip='点击节点内上传区选择或拖入视频文件'),
                'bitrate':(VIDEO_MP3_BITRATES,{'default':VIDEO_MP3_BITRATES[0],'tooltip':'输出 MP3 音频码率（默认 320k 最高音质）'}),
                'start_sec':field('FLOAT',0.,min=0.,max=86400.,step=.5,tooltip='截取起始秒数（0 表示从视频开头提取）'),
                'end_sec':field('FLOAT',0.,min=0.,max=86400.,step=.5,tooltip='截取结束秒数（0 表示提取到视频结尾）'),
                'filename_prefix':field('STRING','Formless_Audio',multiline=False,tooltip='导出 MP3 文件名前缀'),
                'save_path':field('STRING','',multiline=False,tooltip='留空保存到 ComfyUI 默认 output 目录，或点右上角选择自定义目录'),
            }
        }
    def run(self,video_path='',bitrate=VIDEO_MP3_BITRATES[0],start_sec=0.,end_sec=0.,filename_prefix='Formless_Audio',save_path=''):
        return convert_video_to_mp3(video_path=video_path,bitrate=bitrate,start_sec=start_sec,end_sec=end_sec,filename_prefix=filename_prefix,save_path=save_path)

class VideoTrim(_FormlessNode):
    CATEGORY=CAT_UTIL;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('STRING','FLOAT');RETURN_NAMES=('视频路径','裁剪时长')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'video_path':field('STRING','',multiline=False,tooltip='点击节点内上传区选择或拖入视频文件'),
                'start_sec':field('FLOAT',0.,min=0.,max=86400.,step=.1,tooltip='裁剪起始时间（秒，0 表示从头开始）'),
                'end_sec':field('FLOAT',0.,min=0.,max=86400.,step=.1,tooltip='裁剪结束时间（秒，0 表示到视频结尾）'),
                'trim_mode':(VIDEO_TRIM_MODES,{'default':VIDEO_TRIM_MODES[0],'tooltip':'帧精准裁剪确保起止帧精确无黑屏；极速无损直切按关键帧秒出'}),
                'keep_audio':field('BOOLEAN',True,tooltip='保留视频原声，关闭则导出静音视频'),
                'filename_prefix':field('STRING','Formless_Clip',multiline=False,tooltip='导出裁剪视频的文件名前缀'),
                'save_path':field('STRING','',multiline=False,tooltip='留空保存到 ComfyUI 默认 output 目录，或点右上角选择自定义目录'),
            },
            'optional':{
                'video_path_in':('STRING',{'forceInput':True,'tooltip':'可选：接入上游节点输出的视频路径'}),
            },
        }
    def run(self,video_path='',start_sec=0.,end_sec=0.,trim_mode=VIDEO_TRIM_MODES[0],keep_audio=True,filename_prefix='Formless_Clip',save_path='',video_path_in=None):
        src=str(video_path_in).strip() if video_path_in else video_path
        return trim_video_clip(video_path=src,start_sec=start_sec,end_sec=end_sec,trim_mode=trim_mode,keep_audio=keep_audio,filename_prefix=filename_prefix,save_path=save_path)

class VideoCompare(_FormlessNode):
    CATEGORY=CAT_IO;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('STRING','STRING');RETURN_NAMES=('视频A路径','视频B路径')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'upload_a':field('STRING','',multiline=False,tooltip='自定义上传视频 A 路径（由节点内上传按钮自动维护）'),
                'upload_b':field('STRING','',multiline=False,tooltip='自定义上传视频 B 路径（由节点内上传按钮自动维护）'),
                'fps':field('FLOAT',24.,min=1.,max=120.,step=1.,tooltip='当接入上游 IMAGE 帧序列时使用的封装帧率（默认 24fps）'),
            },
            'optional':{
                'video_a':(ANY_VIDEO,{'tooltip':'可选：接入上游视频 A（支持 IMAGE 帧序列、VIDEO 对象或视频路径字符串）'}),
                'video_b':(ANY_VIDEO,{'tooltip':'可选：接入上游视频 B（支持 IMAGE 帧序列、VIDEO 对象或视频路径字符串）'}),
            },
        }
    def run(self,upload_a='',upload_b='',fps=24.,video_a=None,video_b=None):
        return prepare_video_compare(video_a=video_a,video_b=video_b,upload_a=upload_a,upload_b=upload_b,fps=fps)

class BatchLoadImage(_FormlessNode):
    CATEGORY=CAT_IO;FUNCTION='run'
    RETURN_TYPES=('IMAGE','MASK','STRING','INT','INT')
    RETURN_NAMES=('图像','遮罩','文件名','当前序号','总数')
    OUTPUT_IS_LIST=(True,True,True,True,False)
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'folder_path':field('STRING','',multiline=False,tooltip='点击右上角「选择文件夹」或直接拖入多张图片'),
                'run_mode':(BATCH_IMG_RUN_MODES,{'default':BATCH_IMG_RUN_MODES[0],'tooltip':'全部逐张运行：点一次运行自动一张一张跑完所有图；单张调试：只跑当前选中的第 N 张'}),
                'current_index':field('INT',1,min=1,max=999999,step=1,tooltip='单张调试模式下的目标图片序号（从 1 开始）'),
                'start_index':field('INT',1,min=1,max=999999,step=1,tooltip='全部逐张运行模式下的起始序号（支持断点续跑）'),
                'max_count':field('INT',0,min=0,max=999999,step=1,tooltip='本次最多运行的图片张数（0 表示跑完全部）'),
                'sort_mode':(BATCH_IMG_SORT_OPTIONS,{'default':BATCH_IMG_SORT_OPTIONS[0],'tooltip':'文件扫描排序方式（默认按数字自然排序）'}),
                'include_subfolders':field('BOOLEAN',False,tooltip='是否递归扫描子文件夹内的图片'),
            }
        }
    def run(self,folder_path='',run_mode=BATCH_IMG_RUN_MODES[0],current_index=1,start_index=1,max_count=0,sort_mode=BATCH_IMG_SORT_OPTIONS[0],include_subfolders=False):
        return load_batch_images(folder_path=folder_path,run_mode=run_mode,current_index=current_index,start_index=start_index,max_count=max_count,sort_mode=sort_mode,include_subfolders=include_subfolders)
    @classmethod
    def IS_CHANGED(cls,folder_path='',run_mode=BATCH_IMG_RUN_MODES[0],current_index=1,start_index=1,max_count=0,sort_mode=BATCH_IMG_SORT_OPTIONS[0],include_subfolders=False):
        return compute_batch_load_signature(folder_path,run_mode,current_index,start_index,max_count,sort_mode,include_subfolders)

class BatchSaveImage(_FormlessNode):
    CATEGORY=CAT_IO;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('IMAGE','STRING')
    RETURN_NAMES=('图像','保存路径')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'images':('IMAGE',),
                'save_path':field('STRING','',multiline=False,tooltip='留空保存到 output/Formless_Batch；支持绝对路径或相对路径，支持 %date:yyyy-MM-dd%'),
                'name_mode':(BATCH_IMG_NAME_MODES,{'default':BATCH_IMG_NAME_MODES[0],'tooltip':'配合「批量加载图像」的「文件名」端口可直接按原文件名或前后缀保存'}),
                'filename_prefix':field('STRING','Formless',multiline=False,tooltip='文件名前缀或后缀（支持 %date:yyyy-MM-dd%）'),
                'format':(SAVE_FORMAT_OPTIONS,{'default':SAVE_FORMAT_OPTIONS[0],'tooltip':'与保存图像节点一致的无损/高画质极限体积策略'}),
                'conflict_mode':(BATCH_IMG_CONFLICT_MODES,{'default':BATCH_IMG_CONFLICT_MODES[0],'tooltip':'遇到同名文件时自动递增编号不覆盖，或直接覆盖同名文件'}),
                'save_metadata':field('BOOLEAN',False,tooltip='嵌入 ComfyUI 工作流元数据（拖回画布可还原工作流；默认关闭以保护工作流并减小体积）'),
            },
            'optional':{
                'filename':('STRING',{'forceInput':True,'tooltip':'可选：连「批量加载图像」的「文件名」端口即可保留原文件名'}),
                'index':('INT',{'forceInput':True,'tooltip':'可选：连「批量加载图像」的「当前序号」端口用于标注序号'}),
            },
            'hidden':{'prompt':'PROMPT','extra_pnginfo':'EXTRA_PNGINFO','unique_id':'UNIQUE_ID'},
        }
    def run(self,images,save_path='',name_mode=BATCH_IMG_NAME_MODES[0],filename_prefix='Formless',format=SAVE_FORMAT_OPTIONS[0],conflict_mode=BATCH_IMG_CONFLICT_MODES[0],save_metadata=False,filename=None,index=None,prompt=None,extra_pnginfo=None,unique_id=None):
        return save_batch_images(images=images,save_path=save_path,name_mode=name_mode,filename_prefix=filename_prefix,format_mode=format,conflict_mode=conflict_mode,save_metadata=save_metadata,filename=filename,index=index,prompt=prompt,extra_pnginfo=extra_pnginfo,unique_id=unique_id)

class VideoMerge(_FormlessNode):
    CATEGORY=CAT_UTIL;FUNCTION='run';OUTPUT_NODE=True
    RETURN_TYPES=('STRING','FLOAT','INT');RETURN_NAMES=('视频路径','总时长','片段数')
    @classmethod
    def INPUT_TYPES(cls):
        return {
            'required':{
                'clips_json':field('STRING','[]',multiline=False,tooltip='视频片段列表（在节点内拖入或添加视频并拖动排序）'),
                'merge_mode':(VIDEO_MERGE_MODES,{'default':VIDEO_MERGE_MODES[0],'tooltip':'智能统一拼接自动适配不同尺寸、帧率与音轨；极速无损直拼适合同规格视频秒拼'}),
                'scale_mode':(VIDEO_MERGE_SCALE_MODES,{'default':VIDEO_MERGE_SCALE_MODES[0],'tooltip':'当多段视频比例不同时的画面适配方式'}),
                'transition':(VIDEO_MERGE_TRANSITIONS,{'default':VIDEO_MERGE_TRANSITIONS[0],'tooltip':'片段衔接处的转场效果（默认无转场硬切拼接）'}),
                'keep_audio':field('BOOLEAN',True,tooltip='保留视频音频（混合有声/静音片段时自动补齐静音轨道不报错）'),
                'filename_prefix':field('STRING','Formless_Merged',multiline=False,tooltip='合并后输出视频的文件名前缀'),
                'save_path':field('STRING','',multiline=False,tooltip='留空保存到 ComfyUI 默认 output 目录，或点右上角选择自定义目录'),
            },
            'optional':{
                'video_paths_in':('STRING',{'forceInput':True,'tooltip':'可选：接入上游多行或 JSON 数组格式的视频路径列表'}),
            },
        }
    def run(self,clips_json='[]',merge_mode=VIDEO_MERGE_MODES[0],scale_mode=VIDEO_MERGE_SCALE_MODES[0],transition=VIDEO_MERGE_TRANSITIONS[0],keep_audio=True,filename_prefix='Formless_Merged',save_path='',video_paths_in=None):
        return merge_video_clips(
            clips_json=clips_json,
            merge_mode=merge_mode,
            scale_mode=scale_mode,
            transition=transition,
            keep_audio=keep_audio,
            filename_prefix=filename_prefix,
            save_path=save_path,
            video_paths_in=video_paths_in,
        )

NODE_CLASS_MAPPINGS={'H3ExactCanvas':Canvas,'H3ExactFloatScale':FloatScale,'H3ExactKeepTone':KeepTone,'H3ExactEditProtect':EditProtect,'H3ExactRestore':Restore,'H3ExactTileSplit':TileSplit,'H3ExactTileJoin':TileJoin,'H3ExactMaskAnalyze':MaskAnalyze,'H3ExactMaskCrop':MaskCrop,'H3ExactOutpaintCrop':OutpaintSmartCrop,'H3ExactMaskRestore':MaskRestore,'H3ExactSaveImage':SaveOptimalImage,'H3ExactImageCompare':ImageCompare,'H3ExactVOSR2Upscale':VOSR2Upscale,'H3ExactNote':WorkflowNote,'H3ExactLoraLoader':LoraStackLoader,'H3ExactVideoToMP3':VideoToMP3,'H3ExactVideoTrim':VideoTrim,'H3ExactVideoMerge':VideoMerge,'H3ExactVideoCompare':VideoCompare,'H3ExactBatchLoadImage':BatchLoadImage,'H3ExactBatchSaveImage':BatchSaveImage}
NODE_DISPLAY_NAME_MAPPINGS={'H3ExactCanvas':'加载图片与画布预处理','H3ExactFloatScale':'浮点放大','H3ExactKeepTone':'编辑保色','H3ExactEditProtect':'编辑保护','H3ExactRestore':'恢复原图像素','H3ExactTileSplit':'图像分块','H3ExactTileJoin':'分块拼接','H3ExactMaskAnalyze':'遮罩分析','H3ExactMaskCrop':'遮罩裁剪','H3ExactOutpaintCrop':'扩图智能裁剪','H3ExactMaskRestore':'遮罩裁剪恢复','H3ExactSaveImage':'保存图像','H3ExactImageCompare':'图像对比','H3ExactVOSR2Upscale':'VOSR 2.0 极速超分','H3ExactNote':'工作流标注','H3ExactLoraLoader':'多 LoRA 加载器','H3ExactVideoToMP3':'视频转 MP3','H3ExactVideoTrim':'视频裁剪','H3ExactVideoMerge':'视频合并','H3ExactVideoCompare':'视频对比','H3ExactBatchLoadImage':'批量加载图像','H3ExactBatchSaveImage':'批量保存图像'}

for _omni_key,_omni_cls in _OMNI_CLASSES.items():
    NODE_CLASS_MAPPINGS[_omni_key]=_brand_omni_node(_omni_cls)
NODE_DISPLAY_NAME_MAPPINGS.update(_OMNI_DISPLAY_NAMES)

WEB_DIRECTORY='./web'

# Formless Studio integrates memory toolbar actions, native save folder picker, LoRA list API, and H3 OmniDirector REST routes.
from .memory import register_routes
register_routes()
register_save_routes()
register_lora_routes()
register_video_mp3_routes()
register_video_trim_routes()
register_video_merge_routes()
register_video_compare_routes()
register_batch_image_routes()
_register_omni_routes()
