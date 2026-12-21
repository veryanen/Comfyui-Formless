"""Seven narrowly scoped H3 helpers. Uses only ComfyUI, torch, NumPy, Pillow."""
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

CAT_IO='Formless/输入输出'
CAT_UPSCALE='Formless/超分放大'
CAT_TILING='Formless/分块处理'
CAT_MASK='Formless/遮罩'
CAT_EDIT='Formless/编辑修复'
_PKG_MODULE=f'custom_nodes.{os.path.basename(os.path.dirname(os.path.abspath(__file__)))}'

class _OwnModule(type):
    # Prevent misbehaving packs (e.g. ComfyUI-Workflow-Encrypt re-exporting global NODE_CLASS_MAPPINGS)
    # from hijacking RELATIVE_PYTHON_MODULE on Comfyui-Formless nodes during startup.
    def __setattr__(cls,key,value):
        if key=='RELATIVE_PYTHON_MODULE' and value!=_PKG_MODULE:return
        super().__setattr__(key,value)

class _FormlessNode(metaclass=_OwnModule):
    RELATIVE_PYTHON_MODULE=_PKG_MODULE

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

NODE_CLASS_MAPPINGS={'H3ExactCanvas':Canvas,'H3ExactFloatScale':FloatScale,'H3ExactKeepTone':KeepTone,'H3ExactEditProtect':EditProtect,'H3ExactRestore':Restore,'H3ExactTileSplit':TileSplit,'H3ExactTileJoin':TileJoin,'H3ExactMaskAnalyze':MaskAnalyze,'H3ExactMaskCrop':MaskCrop,'H3ExactOutpaintCrop':OutpaintSmartCrop,'H3ExactMaskRestore':MaskRestore,'H3ExactSaveImage':SaveOptimalImage,'H3ExactImageCompare':ImageCompare,'H3ExactVOSR2Upscale':VOSR2Upscale}
NODE_DISPLAY_NAME_MAPPINGS={'H3ExactCanvas':'加载图片与画布预处理','H3ExactFloatScale':'浮点放大','H3ExactKeepTone':'编辑保色','H3ExactEditProtect':'编辑保护','H3ExactRestore':'恢复原图像素','H3ExactTileSplit':'图像分块','H3ExactTileJoin':'分块拼接','H3ExactMaskAnalyze':'遮罩分析','H3ExactMaskCrop':'遮罩裁剪','H3ExactOutpaintCrop':'扩图智能裁剪','H3ExactMaskRestore':'遮罩裁剪恢复','H3ExactSaveImage':'保存图像','H3ExactImageCompare':'图像对比','H3ExactVOSR2Upscale':'VOSR 2.0 极速超分'}
WEB_DIRECTORY='./web'

# Formless integrates memory toolbar actions and native save folder picker without adding extra graph UI chrome.
from .memory import register_routes
register_routes()
register_save_routes()
