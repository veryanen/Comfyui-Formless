"""Deterministic tile geometry, ordered image lists, and normalized blending."""
import math
import torch
from .pixels import resize,snap,half_up
from .color import tile_color

def plan(w,h,mp=0.,tile_mp=4.,overlap=128,multiple=32,max_growth=8.):
    w,h=int(w),int(h);m=max(1,int(multiple));overlap=max(0,int(overlap))
    if min(w,h)<=0 or tile_mp<=0:raise ValueError('图像尺寸和分块像素数必须大于零。')
    source_mp=w*h/1e6
    def size(area):
        s=math.sqrt(area*1e6/(w*h))
        return snap(max(1,half_up(w*s)),m),snap(max(1,half_up(h*s)),m)
    keep=mp<=0
    asked=source_mp if keep else float(mp)
    result=(w,h) if keep else size(asked)
    cap=max(tile_mp,max(1.,max_growth)*source_mp)
    limited=not keep and cap<asked*.9
    redraw=(snap(w,m),snap(h,m)) if keep else size(cap) if limited else result
    rw,rh=redraw
    def side(length,count):
        return length if count<=1 else max(m,min(length,math.ceil((length+(count-1)*overlap)/count/m)*m))
    best=None
    for count in range(1,145):
        candidates=[]
        for cols in range(1,count+1):
            if count%cols:continue
            rows=count//cols;tw,th=side(rw,cols),side(rh,rows)
            if tw*th>tile_mp*1.125*1.03*1e6:continue
            if count>1 and max(tw/th,th/tw)>2.2:continue
            candidates.append(((abs(math.log(tw/th)),cols),cols,rows,tw,th))
        if candidates:best=min(candidates);break
    if best is None:raise ValueError('分块超过144块，请提高单块大小或减小输出。')
    _,cols,rows,tw,th=best
    def starts(length,tile,count):
        return [0] if count<=1 or tile>=length else [half_up(i*(length-tile)/(count-1)) for i in range(count)]
    xs,ys=starts(rw,tw,cols),starts(rh,th,rows)
    return {'result':result,'redraw':redraw,'tile':(tw,th),'boxes':[(x,y,x+tw,y+th) for y in ys for x in xs]}

def split(image,mp=0.,tile_mp=4.,overlap=128,multiple=32,max_growth=8.):
    image=image.float()
    image=image.expand(-1,-1,-1,3) if image.shape[-1]==1 else image[...,:3]
    geometry=plan(image.shape[2],image.shape[1],mp,tile_mp,overlap,multiple,max_growth)
    base=resize(image,*geometry['redraw'])
    pieces=[base[:,y:b,x:r].contiguous() for x,y,r,b in geometry['boxes']]
    return pieces,{'version':1,'geometry':geometry,'reference':pieces}

def join(pieces,metadata,amount=1.):
    g=metadata['geometry'];boxes=g['boxes'];tw,th=g['tile'];rw,rh=g['redraw']
    if len(pieces)==1 and len(boxes)>1 and len(pieces[0])%len(boxes)==0:
        pieces=list(pieces[0].split(len(pieces[0])//len(boxes)))
    if len(pieces)!=len(boxes):raise ValueError('输入分块数量与分块记录不一致。')
    pieces=[x.float().expand(-1,-1,-1,3) if x.shape[-1]==1 else x.float()[...,:3] for x in pieces]
    accum=torch.zeros((max(len(x) for x in pieces),rh,rw,3),dtype=torch.float32)
    weights=torch.zeros((rh,rw),dtype=torch.float32)
    xs,ys=sorted({b[0] for b in boxes}),sorted({b[1] for b in boxes})
    def ramp(length,axis,position):
        i=axis.index(position)
        lo=max(0,axis[i-1]+length-position) if i else 0
        hi=max(0,position+length-axis[i+1]) if i+1<len(axis) else 0
        lo,hi=min(int(lo),length),min(int(hi),length)
        out=torch.ones(length,dtype=torch.float32)
        if lo:out[:lo]=torch.arange(1,lo+1,dtype=torch.float32)/(lo+1)
        if hi:out[length-hi:]*=torch.arange(hi,0,-1,dtype=torch.float32)/(hi+1)
        return out
    for piece,ref,(x,y,r,b) in zip(pieces,metadata['reference'],boxes):
        piece=resize(piece.cpu(),tw,th)
        if amount>0:
            ref=ref.cpu()
            if len(ref) not in (1,len(piece)):ref=ref[:1]
            piece=tile_color(piece,ref,amount)
        weight=ramp(th,ys,y)[:,None]*ramp(tw,xs,x)[None,:]
        accum[:,y:b,x:r]+=piece*weight[None,:,:,None]
        weights[y:b,x:r]+=weight
    image=accum/weights.clamp_min(1e-6)[None,:,:,None]
    return resize(image.clamp_(0,1),*g['result'])
