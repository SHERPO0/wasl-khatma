"""Helpers for turning raw footage into a scene pack: what is sky, what is land and how light it is, on the engine's canvas.
Canvas = 1188x2112 (the 1080x1920 picture plus a margin for the camera); picture point (x, y) = canvas point (x+54, y+96)."""
import numpy as np, cv2, json, os, subprocess
F=np.float32; CW,CH,OX,OY=1188,2112,54,96
def load(f): return cv2.imread(f,cv2.IMREAD_UNCHANGED).astype(F)/65535                     # BGR 0..1
luma=lambda a: a[...,2]*.2126+a[...,1]*.7152+a[...,0]*.0722
def put(im,s,src,dst,border=0,interp=cv2.INTER_LANCZOS4):
    """scale s, source point src lands on picture point dst"""
    im=im.astype(F)
    if s<.8: im=cv2.GaussianBlur(im,(0,0),.42/s)
    M=np.float64([[s,0,dst[0]+OX-src[0]*s],[0,s,dst[1]+OY-src[1]*s]])
    return cv2.warpAffine(im,M,(CW,CH),flags=interp,borderMode=cv2.BORDER_CONSTANT if border is not None else cv2.BORDER_REPLICATE,borderValue=border or 0)
def nblur(img,w,s):
    k=cv2.GaussianBlur(w,(0,0),s)
    if img.ndim==2 or img.shape[2]==1: return (cv2.GaussianBlur(img.reshape(w.shape)*w,(0,0),s)/(k+1e-6))[...,None]
    return cv2.GaussianBlur(img*w[...,None],(0,0),s)/(k[...,None]+1e-6)
def refine(inside,img,reach=7,s=9,lo=.06,hi=.90):
    """soft edge of a rough mask from the colours on both sides of it"""
    a=(inside>.5).astype(np.uint8); k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*reach+1,)*2); sure=cv2.erode(a,k).astype(F); out=1-cv2.dilate(a,k).astype(F)
    A,B=nblur(img,sure,s),nblur(img,out,s); d=A-B; al=((img-B)*d).sum(2)/((d*d).sum(2)+1e-5); al=np.clip((al-lo)/(hi-lo),0,1); al[sure>0]=1; al[out>0]=0; return al.astype(F)
def grab(img,fg,band=20,it=5,seed_fg=None,seed_bg=None):
    """GrabCut around a rough mask: only a band along its edge is decided from the colours"""
    n=(fg>.5).astype(np.uint8); k=np.ones((band*2+1,)*2,np.uint8); er,di=cv2.erode(n,k),cv2.dilate(n,k); g=np.where(n,cv2.GC_PR_FGD,cv2.GC_PR_BGD).astype(np.uint8); g[er>0]=cv2.GC_FGD; g[di==0]=cv2.GC_BGD
    if seed_fg is not None: g[seed_fg>0]=cv2.GC_FGD
    if seed_bg is not None: g[seed_bg>0]=cv2.GC_BGD
    cv2.grabCut((np.clip(img,0,1)**.7*255).astype(np.uint8),g,None,np.zeros((1,65)),np.zeros((1,65)),it,cv2.GC_INIT_WITH_MASK); return ((g==1)|(g==3)).astype(F)
def biggest(m,top=True):
    """keep the part joined to the top edge (sky) or to the bottom (land)"""
    n,l=cv2.connectedComponents((m>.5).astype(np.uint8)); ids=set(np.unique(l[0 if top else -1])) if n>1 else set(); ids.discard(0) if (m[0 if top else -1]<=.5).any() else None
    keep=[i for i in ids if (m[l==i]>.5).all()]; return np.isin(l,keep).astype(F)
def norm(L,mask,p=(1,99.6),mid=.34,clahe=0.):
    """land light brought to one range, so every scene answers the same light the same way"""
    v=L[mask>.6]; a,b=np.percentile(v,p[0]),np.percentile(v,p[1]); x=np.clip((L-a)/max(b-a,1e-4),0,1)
    if clahe:
        c=cv2.createCLAHE(clahe,(6,10)).apply((x*65535).astype(np.uint16)).astype(F)/65535; x=.35*x+.65*c
    m=float(np.median(x[mask>.6])); g=np.clip(np.log(mid)/np.log(max(m,1e-3)),.45,1.8); return (x**g).astype(F)
def inside_out(L,a,r=4):
    """the last few pixels of land before the sky hold some of the sky's light: they are taken from the land behind them"""
    k=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(2*r+1,)*2); inn=cv2.erode((a>.97).astype(np.uint8),k).astype(F); f=nblur(L[...,None],inn,r*.9)[...,0]; w=cv2.GaussianBlur(inn,(0,0),1.); return L*w+f*(1-w)
def fill_down(L,y1):
    """below the footage's last row (picture row y1): its average light, without streaks"""
    y=int(y1)+OY-6; row=cv2.GaussianBlur(np.pad(L[y-6:y].mean(0)[None],((0,0),(400,400)),mode='edge'),(0,0),120)[:,400:-400]; n=CH-y; k=np.clip(np.arange(n)/5.,0,1)[:,None]; last=L[y-1][None]; L=L.copy(); L[y:]=last*(1-k)+row*k; return L
def fade_down(L,y0,y1,to=.08):
    """the foot of the land sinks into the dark where the footage ends (picture rows)"""
    y=np.arange(CH)-OY; k=np.clip((y-y0)/(y1-y0),0,1); k=k*k*(3-2*k); return (L*(1-k[:,None])+L*to*k[:,None]).astype(F)
def save(name,meta,sky=None,land=None,far=None,water=None,cloud=None):
    d=f'/home/claude/packs/{name}'; os.makedirs(d,exist_ok=True); w8=lambda f,a: cv2.imwrite(f'{d}/{f}.png',np.clip(a*255+.5,0,255).astype(np.uint8))
    if sky is not None: w8('sky',sky)
    if land is not None: cv2.imwrite(f'{d}/land.png',np.clip(land*65535,0,65535).astype(np.uint16))
    for n,a in (('far',far),('water',water),('cloud',cloud)):
        if a is not None: w8(n,a)
        elif os.path.exists(f'{d}/{n}.png'): os.remove(f'{d}/{n}.png')
    json.dump({'name':name,**meta},open(f'{d}/pack.json','w'),indent=1,ensure_ascii=False)
def check(name,meta,sky,land,extra=None):
    """a flat view of the pack, to see its masks at a glance: land light over a mid sky, zone and origin drawn"""
    v=np.where(True,sky[...,None]*np.array([.42,.30,.34],F)+(1-sky[...,None])*land[...,None]*np.array([.8,.9,1.],F),0); v=(np.clip(v,0,1)*255).astype(np.uint8)[OY:OY+1920,OX:OX+1080].copy()
    z=meta['zone']; cv2.rectangle(v,(z[0],z[1]),(z[2],z[3]),(0,255,255),2); cv2.circle(v,tuple(int(a) for a in meta['origin']),14,(0,120,255),3); cv2.line(v,(0,meta['horizon']),(1080,meta['horizon']),(0,255,0),1); cv2.putText(v,name,(20,60),0,2,(0,255,255),4); return v
