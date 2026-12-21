"""Multiscale block phase correlation used only to measure a removable tint."""
import math
import torch
import torch.nn.functional as F

def gray(x):return .299*x[...,0].float()+.587*x[...,1].float()+.114*x[...,2].float()

def smooth(x,sigma):
    radius=max(1,math.ceil(3*sigma))
    axis=torch.arange(-radius,radius+1,dtype=torch.float32)
    k=torch.exp(-(axis*axis)/(2*sigma*sigma));k=k/k.sum()
    a=F.conv2d(F.pad(x[None,None],(radius,radius,0,0),mode='replicate'),k.view(1,1,1,-1))
    return F.conv2d(F.pad(a,(0,0,radius,radius),mode='replicate'),k.view(1,1,-1,1))[0,0]

def edges(x,sigma):
    a=F.pad(smooth(x,sigma)[None,None],(1,1,1,1),mode='replicate')
    k=torch.tensor([[1.,0.,-1.],[2.,0.,-2.],[1.,0.,-1.]])/8.
    dx,dy=F.conv2d(a,k.view(1,1,3,3)),F.conv2d(a,k.T.contiguous().view(1,1,3,3))
    e=torch.sqrt(dx*dx+dy*dy+1e-12)[0,0]
    return e/(smooth(e,6.)+.5*e.mean()+1e-6)

def warp_gray(x,m):
    h,w=x.shape
    yy,xx=torch.meshgrid(torch.arange(h,dtype=torch.float64),torch.arange(w,dtype=torch.float64),indexing='ij')
    q=torch.stack((xx,yy,torch.ones_like(xx)),-1)@m.double().T
    grid=torch.stack((2*(q[...,0]+.5)/w-1,2*(q[...,1]+.5)/h-1),-1).float()[None]
    return F.grid_sample(x[None,None].float(),grid,mode='bilinear',padding_mode='border',align_corners=False)[0,0]

def warp_rgb(x,m,w,h):
    yy,xx=torch.meshgrid(torch.arange(h,dtype=torch.float64),torch.arange(w,dtype=torch.float64),indexing='ij')
    q=torch.stack((xx,yy,torch.ones_like(xx)),-1)@m.double().T
    grid=torch.stack((2*(q[...,0]+.5)/w-1,2*(q[...,1]+.5)/h-1),-1).float()[None]
    return F.grid_sample(x.float().permute(2,0,1)[None],grid,mode='bicubic',padding_mode='border',align_corners=False)[0].permute(1,2,0).clamp(0,1)

def phase(a,b):
    n,p,_=a.shape
    hann=torch.hann_window(p,periodic=False);window=hann[:,None]*hann[None,:]
    a=(a-a.mean((-2,-1),keepdim=True))*window
    b=(b-b.mean((-2,-1),keepdim=True))*window
    spec=torch.fft.rfft2(b)*torch.conj(torch.fft.rfft2(a))
    fy,fx=torch.fft.fftfreq(p)[:,None],torch.fft.rfftfreq(p)[None,:]
    filt=torch.exp(-(fx*fx+fy*fy)/(2*.15*.15))
    spec=spec/(spec.abs()+1e-9)*filt
    surface=torch.fft.irfft2(spec,s=(p,p))
    surface=surface/torch.fft.irfft2(filt.to(spec.dtype),s=(p,p))[0,0]
    peak,index=surface.reshape(n,-1).max(1);yy=index//p;xx=index%p;batch=torch.arange(n)
    centre=surface[batch,yy,xx]
    def sub(minus,plus):
        good=(centre>1e-9)&(minus>1e-9)&(plus>1e-9)
        lc,lm,lp=[torch.log(v.clamp(min=1e-9)) for v in (centre,minus,plus)]
        gauss=lm-2*lc+lp;parabola=minus-2*centre+plus
        gok=good&(gauss.abs()>1e-9);pok=parabola.abs()>1e-9
        a=.5*(lm-lp)/torch.where(gok,gauss,torch.ones_like(gauss))
        b=.5*(minus-plus)/torch.where(pok,parabola,torch.ones_like(parabola))
        return torch.where(gok,a,torch.where(pok,b,torch.zeros_like(b))).clamp(-.5,.5)
    dx=xx.float()+sub(surface[batch,yy,(xx-1)%p],surface[batch,yy,(xx+1)%p])
    dy=yy.float()+sub(surface[batch,(yy-1)%p,xx],surface[batch,(yy+1)%p,xx])
    return torch.stack((torch.where(dx>p/2,dx-p,dx),torch.where(dy>p/2,dy-p,dy)),1),peak

def blocks(a,b,size,max_shift=None):
    h,w=a.shape
    def axis(length):
        if length<size:return [length/2]
        return torch.linspace(size//2,length-size//2,max(1,int(round((length-size)/max(8,size//2)))+1)).tolist()
    centres=torch.round(torch.tensor([[x,y] for y in axis(h) for x in axis(w)],dtype=torch.float32))
    def crop(image):
        padded=F.pad(image[None,None],(size,)*4)[0,0]
        y=(torch.round(centres[:,1]).long()-size//2+size).clamp(0,padded.shape[0]-size)
        x=(torch.round(centres[:,0]).long()-size//2+size).clamp(0,padded.shape[1]-size)
        t=torch.arange(size)
        return padded[(y[:,None]+t[None,:])[:,:,None],(x[:,None]+t[None,:])[:,None,:]]
    aa=crop(a);energy=aa.mean((-2,-1));use=energy>.35*energy.median()
    aa=aa[use];bb=crop(b)[use];centres=centres[use]
    shifts,peaks=phase(aa,bb)
    f=torch.fft.fftshift(torch.fft.fftfreq(size))
    kernel=torch.exp(-(f[:,None]**2+f[None,:]**2)/(2*.15*.15))
    sd=float(torch.sqrt((kernel*kernel).sum())/kernel.sum())
    floor=1.3*sd*math.sqrt(2*math.log(size*size))
    weights=torch.where(peaks>floor,peaks,torch.zeros_like(peaks))
    if max_shift is not None:weights=torch.where(torch.linalg.norm(shifts,dim=1)<=max_shift,weights,torch.zeros_like(weights))
    return centres-size//2+(size-1)/2,shifts,weights

def robust_matrix(points,shifts,weights,scale,w,h):
    p,d,base=points.double(),shifts.double(),weights.double()
    cx,cy=(w-1)/2,(h-1)/2;half=max(w,h)/2
    x,y=(p[:,0]-cx)/half,(p[:,1]-cy)/half
    dx,dy=torch.stack((x,torch.ones_like(x)),1),torch.stack((y,torch.ones_like(x)),1)
    weight=base.clone();coef=None
    for _ in range(10):
        if float(weight.sum())<=0:break
        sw=torch.sqrt(weight)[:,None]
        ax=torch.linalg.lstsq(dx*sw,d[:,:1]*sw).solution[:,0]
        ay=torch.linalg.lstsq(dy*sw,d[:,1:]*sw).solution[:,0];coef=ax,ay
        error=torch.linalg.norm(d-torch.stack((dx@ax,dy@ay),1),dim=1)
        active=weight>0
        spread=1.4826*float(error[active].median()) if bool(active.any()) else 1.
        cutoff=min(max(4.685*spread,3*.75*scale),max(8*scale,3*.75*scale))
        weight=base*torch.clamp(1-(error/cutoff)**2,min=0)**2
    if coef is None:return torch.eye(3,dtype=torch.float64),0
    ax,ay=coef
    a=torch.tensor([[float(ax[0]),0.],[0.,float(ay[0])]],dtype=torch.float64)/half
    t=torch.tensor([float(ax[1]),float(ay[1])],dtype=torch.float64)-a@torch.tensor([cx,cy],dtype=torch.float64)
    out=torch.eye(3,dtype=torch.float64);out[:2,:2]+=a;out[:2,2]=t
    return out,int((weight>0).sum())

def measure(source,edited):
    h,w=source.shape[:2]
    if min(h,w,*edited.shape[:2])<64:return None
    a,b=gray(source),gray(edited);prediction=None;last_count=last_blocks=0
    def scaled(x,lh,lw):
        if x.shape==(lh,lw):return x
        return F.interpolate(x[None,None],size=(lh,lw),mode='bilinear',align_corners=False,antialias=lh<x.shape[0] or lw<x.shape[1])[0,0]
    for long_side,size,sigma in ((256,64,1.),(768,96,1.5),(768,96,1.5)):
        s=min(1.,long_side/max(w,h));lw,lh=max(16,round(w*s)),max(16,round(h*s))
        size=min(size,max(16,(min(lw,lh)//2)//8*8))
        sx,sy=w/lw,h/lh
        up=torch.tensor([[sx,0.,.5*sx-.5],[0.,sy,.5*sy-.5],[0.,0.,1.]],dtype=torch.float64)
        down=torch.linalg.inv(up);scale=lw/w
        ae,bl=edges(scaled(a,lh,lw),sigma),scaled(b,lh,lw)
        current=None if prediction is None else down@prediction@up
        if current is None:
            best=None
            for zoom in (1.,1.07,1.14,1.21,1.28,.93,.86):
                guess=None if zoom==1 else torch.tensor([[zoom,0.,(lw-1)/2*(1-zoom)],[0.,zoom,(lh-1)/2*(1-zoom)],[0.,0.,1.]],dtype=torch.float64)
                found=blocks(ae,edges(bl if guess is None else warp_gray(bl,guess),sigma),size)
                if len(found[0])<4:return None
                fitted,count=robust_matrix(*found,scale,lw,lh)
                if best is None or count>best[0]:best=count,fitted if guess is None else guess@fitted,len(found[0])
                if guess is None and count>=.5*len(found[0]):break
            count,matrix,n=best;agreed=count>=6 and count>=.25*n
        else:
            found=blocks(ae,edges(warp_gray(bl,current),sigma),size,max(3.,.2*size))
            n=len(found[0])
            if n<4:return None
            matrix,count=robust_matrix(*found,scale,lw,lh)
            agreed=count>=10 and count>=.25*n
            if not agreed:break
        combined=matrix if current is None else current@matrix
        prediction=up@combined@down;last_count,last_blocks=count,n
        if not agreed:break
    if prediction is None or last_count<10 or last_count<.25*last_blocks:return None
    if abs(float(prediction[0,0])-1)>.2 or abs(float(prediction[1,1])-1)>.2:return None
    return prediction
