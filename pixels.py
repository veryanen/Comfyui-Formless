"""Float-preserving resampling; PIL float Lanczos deliberately avoids uint8."""
import math
import numpy as np
import torch
import torch.nn.functional as F
from PIL import Image

def half_up(x):return int(math.floor(x+.5))
def snap(x,step):
    step=max(1,int(step))
    return max(step,half_up(x/step)*step)

def resize(image,width,height,method='lanczos'):
    width,height=int(width),int(height)
    if image.shape[1:3]==(height,width):return image
    x=image.float()
    if method=='lanczos':
        a=x.detach().cpu().numpy().astype(np.float32,copy=False)
        frames=[]
        for frame in a:
            planes=[]
            for c in range(frame.shape[-1]):
                plane=Image.fromarray(np.ascontiguousarray(frame[...,c]),mode='F')
                planes.append(np.asarray(plane.resize((width,height),Image.Resampling.LANCZOS),dtype=np.float32))
            frames.append(np.stack(planes,-1))
        return torch.from_numpy(np.stack(frames)).clamp_(0,1).to(image.device)
    mode={'nearest':'nearest-exact'}.get(method,method)
    kw={}
    if mode in ('bicubic','bilinear'):
        kw={'align_corners':False,'antialias':height<image.shape[1] or width<image.shape[2]}
    return F.interpolate(x.movedim(-1,1).contiguous(),size=(height,width),mode=mode,**kw).movedim(1,-1).clamp_(0,1)

def double_image(image,factor=2.,multiple=16):
    h,w=image.shape[1:3]
    factor=factor if factor>0 else 1.
    tw,th=max(1,half_up(w*factor)),max(1,half_up(h*factor))
    fit=min(tw/w,th/h)
    return resize(image,snap(max(1,half_up(w*fit)),multiple),snap(max(1,half_up(h*fit)),multiple))
