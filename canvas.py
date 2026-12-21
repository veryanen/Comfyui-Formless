"""Rotate/crop/pad IMAGE data from ComfyUI's native LoadImage."""
import math
import numpy as np
import torch
from PIL import Image,ImageColor,ImageFilter,ImageOps,ImageSequence

def read_picture(path):
    images=[];masks=[];shape=None
    with Image.open(path) as container:
        for page in ImageSequence.Iterator(container):
            rgba=np.array(ImageOps.exif_transpose(page).convert('RGBA'),dtype=np.uint8)
            if shape is not None and shape!=rgba.shape[:2]:raise ValueError('多帧图片的尺寸必须一致。')
            shape=rgba.shape[:2]
            images.append(torch.from_numpy(rgba[...,:3].copy().astype(np.float32)/255))
            masks.append(1-torch.from_numpy(rgba[...,3].copy().astype(np.float32)/255))
            if container.format=='MPO':break
    if not images:raise ValueError('图片没有可读取的帧。')
    return torch.stack(images),torch.stack(masks)

def axis(size,before,after,step):
    step=max(1,int(step));length=((size+before+after+step-1)//step)*step
    extra=length-size-before-after
    if not extra or after>0:return before,after+extra,0,length
    if before>0:return before+extra,after,0,length
    kept=(size//step)*step
    if kept<=0:return before,after+extra,0,length
    return 0,0,(size-kept)//2,kept

def prepare(image,mask=None,rotation=0.,aspect='free',x=0,y=0,width=0,height=0,left=0,top=0,right=0,bottom=0,feather=24,multiple=1,fill='#808080',scale=True,megapixels=16.,method='lanczos',steps=32,keep_picture=False):
    import comfy.utils
    color=ImageColor.getrgb(fill)[:3]
    angle=((float(rotation)+180)%360)-180
    angle=0. if abs(angle)<.00005 else round(angle,4)
    frames=[];masks=[];common_geometry=None
    for i,frame in enumerate(image.detach().float().cpu()):
        data=(frame[...,:3].clamp(0,1).numpy()*255).round().astype(np.uint8)
        alpha=np.full(data.shape[:2],255,dtype=np.uint8)
        if mask is not None:
            a=mask[i if len(mask)>1 else 0]
            if a.shape!=frame.shape[:2]:
                if bool(a.any()):raise ValueError('透明度遮罩尺寸与图像不一致。')
            else:alpha=((1-a.detach().float().cpu().numpy())*255).round().clip(0,255).astype(np.uint8)
        original=Image.fromarray(data,'RGB').convert('RGBA')
        if int(alpha.min())*100<255*90:
            maximum=int(alpha.max())
            retained=alpha.astype(np.int32)*100>=maximum*90 if maximum else np.zeros(alpha.shape,bool)
            alpha=np.where(retained,255,0).astype(np.uint8)
        original.putalpha(Image.fromarray(alpha))
        def rotate(im):return im.copy() if angle==0 else im.rotate(-angle,resample=Image.Resampling.BICUBIC,expand=True,fillcolor=(*color,0))
        rotated=rotate(original);rw,rh=rotated.size
        cx,cy=min(max(0,int(x)),rw-1),min(max(0,int(y)),rh-1)
        cw=min(max(1,int(width)),rw-cx) if width>0 else rw-cx
        ch=min(max(1,int(height)),rh-cy) if height>0 else rh-cy
        if aspect!='free':
            aw,ah=(rw,rh) if aspect=='source' else tuple(int(t) for t in aspect.split(':'))
            fh,fw=cw*ah//aw,ch*aw//ah
            if ch!=fh and cw!=fw:
                if cw*ah>ch*aw:cw=max(1,fw)
                else:ch=max(1,fh)
        pl,pr,trimx,ow=axis(cw,max(0,int(left)),max(0,int(right)),multiple)
        pt,pb,trimy,oh=axis(ch,max(0,int(top)),max(0,int(bottom)),multiple)
        if max(ow,oh)>65536:raise ValueError('画布单边不能超过65536像素。')
        cw,ch=ow-pl-pr,oh-pt-pb;cx+=trimx;cy+=trimy
        region=(cx,cy,cx+cw,cy+ch);cut=rotated.crop(region);coverage=cut.getchannel('A')
        if keep_picture:
            cut=rotate(Image.fromarray(data,'RGB').convert('RGBA')).crop(region)
        opaque=Image.new('RGB',cut.size,color);opaque.paste(cut.convert('RGB'),mask=cut.getchannel('A'))
        out=Image.new('RGB',(ow,oh),color);out.paste(opaque,(pl,pt))
        missing=Image.new('L',(ow,oh),255)
        missing.paste(Image.fromarray(255-np.asarray(coverage,dtype=np.uint8)),(pl,pt))
        if feather>0:
            a=np.asarray(missing,dtype=np.uint8)
            b=np.asarray(missing.filter(ImageFilter.GaussianBlur(min(4096,int(feather)))),dtype=np.uint16)
            missing=Image.fromarray(np.maximum(a,np.minimum(b*2,255).astype(np.uint8)))
        frames.append(torch.from_numpy(np.array(out).astype(np.float32)/255))
        masks.append(torch.from_numpy(np.array(missing).astype(np.float32)/255))
        geometry=(pl,pt,cw,ch,ow,oh)
        if common_geometry is not None and common_geometry!=geometry:raise ValueError('批次图像的变换尺寸必须一致。')
        common_geometry=geometry
    out,missing=torch.stack(frames),torch.stack(masks)
    if scale:
        pl,pt,cw,ch,ow,oh=common_geometry
        step=max(1,int(steps));factor=(max(1.,float(megapixels)*1048576)/(ow*oh))**.5
        tw,th=max(step,round(ow*factor/step)*step),max(step,round(oh*factor/step)*step)
        if (tw,th)!=(ow,oh):
            x0,y0=min(round(pl*tw/ow),tw-1),min(round(pt*th/oh),th-1)
            x1,y1=min(tw,max(x0+1,round((pl+cw)*tw/ow))),min(th,max(y0+1,round((pt+ch)*th/oh)))
            part=comfy.utils.common_upscale(out[:,pt:pt+ch,pl:pl+cw].movedim(-1,1),x1-x0,y1-y0,method,'disabled').movedim(1,-1).clamp(0,1)
            placed=torch.tensor([c/255 for c in color]).to(out).expand(len(out),th,tw,-1).clone();placed[:,y0:y1,x0:x1]=part
            m=missing.new_ones((len(out),th,tw));inside=missing[:,pt:pt+ch,pl:pl+cw]
            m[:,y0:y1,x0:x1]=comfy.utils.common_upscale(inside[:,None],x1-x0,y1-y0,'bilinear','disabled')[:,0].clamp(0,1) if bool(inside.any()) else 0.
            out,missing=placed,m
    return out,missing
