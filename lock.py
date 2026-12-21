"""Per-execution sampling protection state; no global or cross-user state."""
import torch
import torch.nn.functional as F

def blur(x,r):
    return x if r<=0 else F.avg_pool2d(F.pad(x,(r,)*4,mode='replicate'),2*r+1,stride=1)
def radius(x):return max(1,round(min(x.shape[-2:])/54))

def project(x,move,inverse=False):
    h,w=x.shape[-2:];theta=torch.zeros(len(x),2,3,device=x.device,dtype=torch.float32 if inverse else x.dtype)
    if inverse:
        theta[:,0,0]=1/(1+move[0]);theta[:,1,1]=1/(1+move[1])
        theta[:,0,2]=-2*move[2]/(1+move[0])/w;theta[:,1,2]=-2*move[3]/(1+move[1])/h
    else:
        theta[:,0,0]=1+move[0];theta[:,1,1]=1+move[1]
        theta[:,0,2]=2*move[2]/w;theta[:,1,2]=2*move[3]/h
    grid=F.affine_grid(theta,list(x.shape),align_corners=False)
    return F.grid_sample(x.float() if inverse else x,grid,mode='bicubic' if inverse else 'bilinear',padding_mode='border',align_corners=False)

def movement(pred,source):
    pred,source=pred.float(),source.float()
    result=torch.zeros(4,device=pred.device,dtype=torch.float32)
    limits=torch.tensor([.05,.05,4.,4.],device=pred.device)
    for level in (4,2,1):
        if min(pred.shape[-2:])//level<16:continue
        a,b=[blur(F.avg_pool2d(x,level) if level>1 else x,1) for x in (pred,source)]
        h,w=a.shape[-2:]
        yy=(torch.arange(h,device=a.device,dtype=torch.float32)+.5-h/2)[:,None].expand(h,w)
        xx=(torch.arange(w,device=a.device,dtype=torch.float32)+.5-w/2)[None,:].expand(h,w)
        fit=result.clone();fit[2:]=fit[2:]/level
        for _ in range(6):
            placed=project(b,fit);delta=a-placed
            delta=delta-delta.flatten(2).median(2).values[:,:,None,None]
            border=F.pad(placed,(1,)*4,mode='replicate')
            gx=(border[...,1:-1,2:]-border[...,1:-1,:-2])/2
            gy=(border[...,2:,1:-1]-border[...,:-2,1:-1])/2
            size=delta.abs().mean(1,keepdim=True);quiet=(size<=size.flatten().median()).float()
            quiet[...,:2,:]=0;quiet[...,-2:,:]=0;quiet[...,:,:2]=0;quiet[...,:,-2:]=0
            j=(torch.stack((gx*xx,gy*yy,gx,gy),-1)*quiet[...,None]).reshape(-1,4)
            normal=j.T@j+1e-6*torch.eye(4,device=a.device)
            try:change=torch.linalg.solve(normal,j.T@(delta*quiet).reshape(-1))
            except RuntimeError:return torch.zeros_like(result)
            if not bool(torch.isfinite(change).all()):return torch.zeros_like(result)
            fit=fit+change
            if float(change.abs().max())<1e-4:break
        result=fit.clone();result[2:]=result[2:]*level
        result=torch.maximum(torch.minimum(result,limits),-limits)
    return result

def moves(pred,source):return [movement(pred[i:i+1],source[:1]) for i in range(len(pred))]

def align_back(pred,offsets):
    frames=[]
    for x,m in zip(pred.split(1),offsets):
        h,w=x.shape[-2:]
        corner=(m[0].abs()*w/2+m[2].abs()).maximum(m[1].abs()*h/2+m[3].abs())
        frames.append(x if float(corner)<.1 else project(x,m,True).to(x.dtype))
    return torch.cat(frames)

def change_magnitude(pred,source,offsets):
    pred,source=pred.float(),source.float();out=[]
    for x,m in zip(pred.split(1),offsets):
        diff=x-project(source[:1],m)
        diff=diff-diff.flatten(2).median(2).values[:,:,None,None]
        out.append(diff.abs().mean(1,keepdim=True))
    value=torch.cat(out)/source.std().clamp_min(1e-6)
    return blur(value,radius(value))

def global_change(pred,source):
    diff=(pred-source).float()
    diff=diff-diff.flatten(2).median(2).values[:,:,None,None]
    diff=blur(diff,max(1,round(min(diff.shape[-2:])/30)))
    error=(diff*diff).mean(1).sqrt().flatten(1)
    return torch.quantile(error[:,::max(1,error.shape[1]//200000)],.2,dim=1)/source.float().std().clamp_min(1e-6)

def quantile(x,q):
    flat=x.flatten(1)
    return torch.quantile(flat[:,::max(1,flat.shape[1]//200000)],q,dim=1)

def core_mask(magnitude,noise,tolerance,previous=None):
    score=magnitude/noise.clamp_min(1e-6)[:,None,None,None]
    weak=(score>2*tolerance).float();core=(score>3*tolerance).float()
    if previous is not None:weak,core=torch.maximum(weak,previous),torch.maximum(core,previous)
    for _ in range(sum(core.shape[-2:])):
        grown=F.max_pool2d(core,3,stride=1,padding=1)*weak
        if torch.equal(grown,core):break
        core=grown
    return core

def feather_latent(core):
    r=radius(core)
    return blur(F.max_pool2d(core,2*r+1,stride=1,padding=r),r)

class Protection:
    def __init__(self,mode='auto',tolerance=1.):
        self.mode,self.tolerance=mode,float(tolerance)
        self.source=self.latent=self.user_mask=None
        self.last_sigma=None;self.initial_sigma=1.
        self.reset()

    def reset(self):
        self.status='waiting';self.mask=self.core=self.noise=None
        self.broad=self.wide=self.top=self.peak=None
        self.first=True;self.decided=False

    def hook(self,args):
        pred=args['denoised'];sigma=float(args['sigma'].flatten()[0])
        if self.last_sigma is None or sigma>=self.last_sigma:self.reset()
        self.last_sigma=sigma
        if self.latent is None or self.status in ('whole picture','size','video','vae'):return pred
        video=pred.ndim==5
        if video and pred.shape[2]!=1:self.status='video';return pred
        flat=pred[:,:,0] if video else pred
        src=self.latent[:,:,0] if self.latent.ndim==5 else self.latent
        if src.shape[1]!=flat.shape[1]:self.status='vae';return pred
        src=src.to(device=flat.device,dtype=torch.float32)
        h,w=flat.shape[-2:];sh,sw=src.shape[-2:]
        if (h,w)!=(sh,sw):
            if abs(sh/h-1)>.04 or abs(sw/w-1)>.04:self.status='size';return pred
            src=F.interpolate(src,size=(h,w),mode='bilinear',align_corners=False)
        def packed(x):return x[:,:,None] if video else x
        if self.status=='soft':return packed(align_back(flat,moves(flat,src)))
        if self.user_mask is not None:
            m=self.user_mask
            if m.ndim==2:m=m[None]
            m=m[:1,None].to(device=flat.device,dtype=torch.float32)
            m=F.interpolate(m,size=(h,w),mode='bilinear',align_corners=False).clamp(0,1)
            mask=feather_latent(m).expand(len(flat),-1,-1,-1)
        else:
            if self.first:
                self.initial_sigma=sigma;self.broad=float(global_change(flat,src).max())
                if self.mode=='auto' and self.broad>.243:self.status='whole picture';return pred
            offsets=moves(flat,src);magnitude=change_magnitude(flat,src,offsets)
            sigmas=(args.get('model_options') or {}).get('transformer_options',{}).get('sample_sigmas')
            decide=sigmas is None or len(sigmas)<2 or sigma<=float(sigmas[-2])*1.0001 or sigma<=.8*self.initial_sigma
            if not self.decided and not decide:
                self.first=False;self.status='watching'
                return pred if self.broad>.243 else packed(align_back(flat,offsets))
            if not self.decided:
                self.decided=True;self.noise=quantile(magnitude,.1)
                score=(magnitude/self.noise.clamp_min(1e-6)[:,None,None,None]).flatten(1)
                self.top=float(score.max(1).values.min());self.peak=float(torch.quantile(score[:,::max(1,score.shape[1]//200000)],.99,dim=1).min())
                self.wide=float(core_mask(magnitude,self.noise,self.tolerance).flatten(1).mean(1).max())
                thin=self.top<4 or (self.wide>=.1 and self.peak<4)
                if self.mode=='auto' and not self.first and thin:
                    self.status='soft';return packed(align_back(flat,offsets))
            old=self.core if self.core is not None and len(self.core)==len(flat) else None
            self.core=core_mask(magnitude,self.noise.to(magnitude.device),self.tolerance,old.to(magnitude.device) if old is not None else None).detach()
            mask=feather_latent(self.core)
        self.first=False;self.mask=mask.detach();self.status='locked'
        keep=(1-mask).to(flat.dtype)
        return packed(flat*(1-keep)+src.to(flat.dtype)*keep)

    def full_mask(self,h,w):
        if self.status!='locked' or self.mask is None:return None
        return F.interpolate(self.mask.float().cpu(),size=(h,w),mode='bilinear',align_corners=False)[:,0].clamp(0,1)

    def report(self):
        if self.status=='locked':
            percent=float((self.mask<.5).float().mean())*100
            return f'编辑保护：保留原图 {percent:.0f}%，编辑区域 {100-percent:.0f}%。'
        return {'whole picture':'编辑涉及整张图片，自动跳过区域保护。','soft':'检测到全图轻微变化，仅校正位置。','off':'编辑保护已关闭。','size':'原图与结果尺寸不匹配，已跳过保护。','video':'仅支持单张图像。','vae':'模型与VAE通道不匹配，已跳过保护。','watching':'正在判断编辑区域。','waiting':'编辑保护尚未执行。'}.get(self.status,self.status)

def paste_original(result,source,mask,feather):
    n,h,w=result.shape[:3];edit=mask[:,None].float()
    if len(edit) not in (1,n):edit=edit[:1]
    if feather>0:edit=blur(F.max_pool2d(edit,2*feather+1,stride=1,padding=feather),feather)
    original=source[...,:3].float()
    if original.shape[1:3]!=(h,w):original=F.interpolate(original.movedim(-1,1),size=(h,w),mode='bicubic',align_corners=False,antialias=True).movedim(1,-1).clamp(0,1)
    weight=edit.movedim(1,-1).to(result.device,result.dtype)
    out=result.clone();out[...,:3]=result[...,:3]*weight+original.to(result.device,result.dtype)*(1-weight)
    return out,edit[:,0].expand(n,-1,-1).clone()
