"""CIELAB calculations and robust edit-tone correction. No node-pack imports."""
import torch
import torch.nn.functional as F

WHITE=(0.95047,1.,1.08883)
XYZ=((.4124564,.3575761,.1804375),(.2126729,.7151522,.0721750),(.0193339,.1191920,.9503041))
RGB=((3.2404542,-1.5371385,-.4985314),(-.9692660,1.8760108,.0415560),(.0556434,-.2040259,1.0572252))

def lab(image, legacy=False):
    x=image.double().clamp(0,1) if legacy else image.clamp(0,1)
    linear=torch.where(x>.04045,((x+.055)/1.055)**2.4,x/12.92)
    xyz=linear@x.new_tensor(XYZ).T
    v=xyz/x.new_tensor(WHITE)
    d=6/29
    if legacy:
        f=torch.where(v>.008856,v.clamp(min=1e-9)**(1/3),7.787*v+16/116)
    else:
        f=torch.where(v>d**3,v.clamp_min(1e-12)**(1/3),v/(3*d**2)+4/29)
    return torch.stack((116*f[...,1]-16,500*(f[...,0]-f[...,1]),200*(f[...,1]-f[...,2])),-1)

def rgb(value, legacy=False):
    y=(value[...,0]+16)/116
    f=torch.stack((y+value[...,1]/500,y,y-value[...,2]/200),-1)
    d=6/29
    v=torch.where(f>.206893,f**3,(f-16/116)/7.787) if legacy else torch.where(f>d,f**3,3*d**2*(f-4/29))
    linear=((v*value.new_tensor(WHITE))@value.new_tensor(RGB).T)
    linear=linear.clamp(0,1) if legacy else linear.clamp_min(0)
    return torch.where(linear>.0031308,1.055*linear**(1/2.4)-.055,12.92*linear).clamp(0,1)

def apply_tone(x,p):
    gain,offset,saturation,tint,pivot=p
    return torch.cat((x[...,:1]*gain+offset,(x[...,1:]-pivot)*saturation+pivot+tint),-1)

def fit_tone(x,y):
    subset=torch.ones(len(x),dtype=torch.bool,device=x.device)
    p=(1.,0.,1.,x.new_zeros(2),x[:,1:].mean(0))
    for iteration in range(4):
        a,b=x[subset],y[subset]
        if len(a)<16:break
        u,v=a[:,0],b[:,0]
        um,vm=u.mean(),v.mean()
        variance=((u-um)**2).sum()
        gain=float(((u-um)*(v-vm)).sum()/variance) if variance>1e-6 else 1.
        gain=min(max(gain,.7),1.3)
        offset=float(vm-gain*um)
        pivot=a[:,1:].mean(0)
        ac,bc=a[:,1:]-pivot,b[:,1:]-b[:,1:].mean(0)
        variance=(ac*ac).sum()
        saturation=float((ac*bc).sum()/variance) if variance>1e-6 else 1.
        saturation=min(max(saturation,.6),1.3)
        tint=(b[:,1:]-a[:,1:]).mean(0)
        p=gain,offset,saturation,tint,pivot
        error=(apply_tone(x,p)-y).norm(dim=-1)
        subset=subset&(error<=torch.quantile(error[subset],.6))
    return p

def kept_color(image,reference,strength=1.,mask=None,invert=False):
    image,reference=image.float(),reference.float()
    amount=max(0.,min(1.,float(strength)))
    if not amount:return image
    if image.ndim!=4 or reference.ndim!=4 or image.shape[1:3]!=reference.shape[1:3]:
        raise ValueError('保色校正要求原图与结果的宽高一致。')
    if reference.shape[0] not in (1,image.shape[0]):raise ValueError('参考图批次数不匹配。')
    if mask is not None:
        if mask.ndim==2:mask=mask[None]
        if mask.shape[1:]!=image.shape[1:3] or mask.shape[0] not in (1,image.shape[0]):raise ValueError('遮罩尺寸或批次数不匹配。')
        mask=mask.float().clamp(0,1)
        if invert:mask=1-mask
        if len(mask)==1 and len(image)>1:mask=mask.expand(len(image),-1,-1)
    corrected=[]
    for i,frame in enumerate(image):
        a=lab(frame[...,:3][None])[0]
        b=lab(reference[i if len(reference)>1 else 0:i+1 if len(reference)>1 else 1,...,:3])[0]
        x,y=a.reshape(-1,3),b.reshape(-1,3)
        if mask is not None:
            region=mask[i if len(mask)>1 else 0].reshape(-1)>.5
            x,y=x[region],y[region]
        if len(x)<64:corrected.append(frame[...,:3]);continue
        if len(x)>200000:
            stride=len(x)//200000+1
            x,y=x[::stride],y[::stride]
        p=fit_tone(x.double(),y.double())
        p=tuple(t.to(a.dtype) if isinstance(t,torch.Tensor) else t for t in p)
        corrected.append(rgb(apply_tone(a,p)[None])[0])
    matched=torch.stack(corrected)
    weight=torch.full((len(image),1,1,1),amount,dtype=image.dtype,device=image.device).expand(len(image),image.shape[1],image.shape[2],1) if mask is None else (mask*amount)[...,None]
    original=image[...,:3]
    result=torch.where(weight>0,original+weight*(matched-original),original)
    return torch.cat((result,image[...,3:]),-1) if image.shape[-1]>3 else result

def tile_color(tile,reference,amount):
    def cells(image):
        h,w=image.shape[1:3];s=32/max(h,w)
        size=max(2,min(h,round(h*s))),max(2,min(w,round(w*s)))
        return lab(F.interpolate(image.movedim(-1,1),size=size,mode='area').movedim(1,-1))
    x,y=cells(tile),cells(reference)
    xm,ym=x.mean((1,2),keepdim=True),y.mean((1,2),keepdim=True)
    var=((x-xm)**2).mean((1,2),keepdim=True)
    covariance=((x-xm)*(y-ym)).mean((1,2),keepdim=True)
    gain=((covariance+.5**2)/(var+.5**2)).clamp(0,3)
    matched=rgb((lab(tile)-xm)*gain+ym)
    return tile+(matched-tile)*amount
