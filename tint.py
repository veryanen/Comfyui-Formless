import math
import torch
import torch.nn.functional as F
from .alignment import measure,warp_rgb
from .color import lab,rgb

def estimate(edited,source):
    def small(x):
        h,w=x.shape[:2];s=1536/max(h,w)
        if s>=1:return x.float()
        return F.interpolate(x.movedim(-1,0)[None].float(),size=(max(1,round(h*s)),max(1,round(w*s))),mode='bilinear',align_corners=False,antialias=True)[0].movedim(0,-1)
    source,edited=small(source[...,:3]),small(edited[...,:3])
    matrix=measure(source,edited)
    if matrix is None:return None,0.
    h,w=source.shape[:2]
    edited=F.interpolate(edited.movedim(-1,0)[None],size=(h,w),mode='bilinear',align_corners=False)[0].movedim(0,-1)
    try:aligned=warp_rgb(edited,matrix,w,h)
    except Exception:aligned=edited
    cell=max(4,round(8/math.sqrt(1e6/(w*h))))
    def average(x):return F.avg_pool2d(x.movedim(-1,0)[None],cell,stride=cell)[0].movedim(0,-1)
    delta=lab(average(aligned),True)-lab(average(source),True)
    border=max(1,int(delta.shape[0])//12)
    delta=delta[border:-border,border:-border].reshape(-1,3)
    if len(delta)<50:return None,0.
    centre=delta.median(0).values;share=1.
    for _ in range(5):
        near=(delta-centre).norm(dim=1)<4.
        if int(near.sum())<50:break
        centre=delta[near].mean(0);share=float(near.double().mean())
    return [float(v) for v in centre],share

def remove(images,source):
    out=images.clone();taken=None
    for i in range(len(images)):
        shift,share=estimate(images[i],source[0])
        if shift is None or share<.15:continue
        l,a,b=shift
        if not (.5<=a<=10 and -8<=b<=0 and -1<=l<=6):continue
        frame=images[i:i+1].clone()
        frame[...,:3]=rgb(lab(frame[...,:3],True)-torch.tensor(shift,dtype=torch.float64),True).to(frame.dtype)
        out[i:i+1]=frame
        if taken is None or abs(a)>abs(taken[1]):taken=shift
    return out,taken
