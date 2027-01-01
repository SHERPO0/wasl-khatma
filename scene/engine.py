"""Scene engine: one short ayah over a real landscape, lit by the recitation.
The land, the water and the clouds are real footage (a scene pack); all their light is one designed field that rises with the voice.
   python3 engine.py still <job dir> <second|frame> ...   ->  <job dir>/s_<n>.png
   python3 engine.py part  <job dir> <first> <last> <out.mp4>
A job dir holds job.json (see make.py), words.npz (the lettering) and label.png.
"""
import sys, json, subprocess, os, time, ctypes, hashlib
import numpy as np, cv2
cv2.setNumThreads(1)
HERE=os.path.dirname(os.path.abspath(__file__)); F=np.float32
W,H,QW,QH=1080,1920,270,480; CW,CH=1188,2112; OX,OY=54,96; FPS=30; LOOP=30; OPEN=15
def core():
    src=f'{HERE}/core.c'; so=f"/tmp/scene-core-{hashlib.md5(open(src,'rb').read()).hexdigest()[:10]}.so"
    if not os.path.exists(so): subprocess.run(['gcc','-O3','-march=native','-ffast-math','-shared','-fPIC',src,'-o',so+f'.{os.getpid()}','-lm'],check=True); os.replace(so+f'.{os.getpid()}',so)
    return ctypes.CDLL(so)
C=core(); P=lambda a: None if a is None else a.ctypes.data_as(ctypes.c_void_p); c_f,c_i=ctypes.c_float,ctypes.c_int
def smooth(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def keys(t,ks):
    if t<=ks[0][0]: return ks[0][1]
    for (a,va),(b,vb) in zip(ks,ks[1:]):
        if t<=b: s=(t-a)/max(b-a,1e-6); return va+(vb-va)*s*s*(3-2*s)
    return ks[-1][1]
mix=lambda a,b,k: a+(b-a)*k
rgb=lambda h: np.array([int(h[i:i+2],16)/255 for i in (1,3,5)],F)
# ---- colour ramp in OKLab
s2l=lambda c: np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
def l2s(c): c=np.clip(c,0,1); return np.where(c<=.0031308,c*12.92,1.055*c**(1/2.4)-.055)
M1=np.array([[.4122214708,.5363325363,.0514459929],[.2119034982,.6806995451,.1073969566],[.0883024619,.2817188376,.6299787005]])
M2=np.array([[.2104542553,.7936177850,-.0040720468],[1.9779984951,-2.4285922050,.4505937099],[.0259040371,.7827717662,-.8086757660]])
STOPS=[0,.16,.32,.47,.61,.74,.85,.94,1]
def ramp(cols,n=4096):
    lab=np.cbrt(s2l(np.stack([rgb(c) for c in cols]).astype(float))@M1.T)@M2.T; x=np.linspace(0,1,n)
    L=np.stack([np.interp(x,STOPS,lab[:,k]) for k in range(3)],1); k=np.hanning(int(n*.09)); k/=k.sum(); p=len(k)//2
    L=np.stack([np.convolve(np.pad(L[:,j],p,mode='edge'),k,'same')[p:-p] for j in range(3)],1)
    return np.ascontiguousarray(l2s(((L@np.linalg.inv(M2).T)**3)@np.linalg.inv(M1).T).astype(F))
yy,xx=np.mgrid[0:QH,0:QW].astype(F); yy=yy*4+1.5; xx=xx*4+1.5
def fbm(size,octs,seed):
    r=np.random.default_rng(seed); out=np.zeros((size,size),F); a=1
    for o in range(octs):
        g=np.pad(r.standard_normal((4*2**o,4*2**o)).astype(F),2,mode='wrap'); u=((np.arange(size)+.5)/(size/(4*2**o))+1.5).astype(F); mx,my=np.meshgrid(u,u); out+=a*cv2.remap(g,mx,my,cv2.INTER_CUBIC); a*=.5
    return out/out.std()
NOISE=fbm(512,3,7); NOISE2=fbm(512,5,11)
def drift(n,sx,sy,dx,dy): return cv2.remap(n,((xx/sx*512+dx)%512).astype(F),((yy/sy*512+dy)%512).astype(F),cv2.INTER_LINEAR,borderMode=cv2.BORDER_WRAP)
def tiles(sig,seed,k=4):
    r=np.random.default_rng(seed); o=[]
    for _ in range(k):
        g=r.standard_normal((H+256,W+256),dtype=F); g=cv2.GaussianBlur(g,(0,0),sig) if sig else g; o.append(np.ascontiguousarray(np.clip(g/g.std()*32,-127,127).astype(np.int8)))
    return o
class Grain:
    """film grain: a few drawn fields at a new place every time, so none is seen twice in a row"""
    def __init__(s,sig,seed): s.t=tiles(sig,seed); s.seed=seed
    def at(s,n):
        r=np.random.default_rng(s.seed*7919+n); g=s.t[int(r.integers(4))]; a,b=(int(v) for v in r.integers(0,256,2)); return ctypes.c_void_p(g.ctypes.data+a*(W+256)+b)
def blurq(a,s): return cv2.GaussianBlur(a,(0,0),s/4)
def starfield(seed,n,size=2300):
    """stars as a camera sees them: many faint ones, few bright, a little uneven across the sky"""
    r=np.random.default_rng(seed); im=np.zeros((size,size),F); dens=cv2.resize(NOISE2,(size,size)); dens=np.clip(.55+.4*dens,0.05,2)
    xy=r.random((n*3,2))*(size-8)+4; keep=r.random(n*3)<dens[xy[:,1].astype(int),xy[:,0].astype(int)]/1.6; xy=xy[keep][:n]
    mag=np.clip(.10*(r.random(len(xy))**(-1/1.55)),0,1.6); sig=.62+.42*np.clip(mag-.35,0,1)
    for (x,y),m,s in zip(xy,mag,sig):
        x0,y0=int(x)-4,int(y)-4
        if x0<0 or y0<0 or x0+9>size or y0+9>size: continue
        gx=np.exp(-.5*((np.arange(9)+x0-x)/s)**2); gy=np.exp(-.5*((np.arange(9)+y0-y)/s)**2); im[y0:y0+9,x0:x0+9]+=m*np.outer(gy,gx)
        if m>.8: im[y0:y0+9,x0:x0+9]+=.10*m*np.exp(-.5*(((np.arange(9)+x0-x)[None]**2+(np.arange(9)+y0-y)[:,None]**2)/9))
    return (np.clip(im,0,1)*255).astype(np.uint8)

class Scene:
    def __init__(s,job):
        s.dir=job; J=s.J=json.load(open(f'{job}/job.json')); pk=J['pack']; K=s.K=json.load(open(f'{pk}/pack.json')); L=s.L=json.load(open(f'{HERE}/looks.json'))[J['look']]
        rd=lambda f,fl=cv2.IMREAD_UNCHANGED: cv2.imread(f'{pk}/{f}',fl) if os.path.exists(f'{pk}/{f}') else None
        s.sky=rd('sky.png'); s.land=rd('land.png'); s.far=rd('far.png'); s.water=rd('water.png'); s.cloudstill=rd('cloud.png')
        if s.land is None: s.land=np.zeros((CH,CW),np.uint16)
        if s.land.dtype==np.uint8: s.land=s.land.astype(np.uint16)*257
        s.lut=ramp(L['ramp']); s.N=J['frames']; s.T=s.N/FPS; s.tc=J['climax']; s.tv=J['voice_end']; s.rng=J.get('seed',1); s.quick=J.get('open')=='quick'; s.lead=J.get('lead',0); s.floor=K.get('quick_light',.26) if s.quick else 0.
        s.lx,s.ly=K['origin']; s.hz=K['horizon']; s.moon=K.get('light')=='moon'
        s.cream,s.gold,s.ghostc,s.starc=(np.ascontiguousarray(rgb(L[k])) for k in ('cream','gold','ghost','stars'))
        lum=lambda c: float(c@np.array([.2126,.7152,.0722]))
        g=s.lut[int(.86*4095)]; s.halc=(g/max(lum(g),1e-3)*np.array([.62,.60,.62],F)).astype(F); g=s.lut[int(.88*4095)]; s.glowc=np.clip(g*1.08,0,1).astype(F)
        # the land's own colour: the ramp's hue at night and at dawn, held back so rock stays rock
        def tint(u,sat): c=s.lut[int(u*4095)]; c=c/max(lum(c),1e-3); return np.clip(1+(c-1)*sat,.25,1.9).astype(F)
        s.tn,s.td=tint(.30,K.get('tint',[.42,.50])[0]),tint(.80,K.get('tint',[.42,.50])[1])
        z=np.load(f'{job}/words.npz',allow_pickle=True); s.words=[dict(m=z[f'm{i}'],**J['words'][i]) for i in range(len(J['words']))]
        s.all=np.zeros((H,W),np.uint8)
        for w in s.words: a,b=w['y'],w['x']; h,v=w['m'].shape; s.all[a:a+h,b:b+v]=np.maximum(s.all[a:a+h,b:b+v],w['m'])
        q=cv2.resize(s.all.astype(F)/255,(QW,QH),interpolation=cv2.INTER_AREA); s.shade=np.ascontiguousarray(np.clip(blurq(q,26)*1.7+blurq(q,70)*1.1,0,1).astype(F))
        s.lab=np.ascontiguousarray(cv2.imread(f'{job}/label.png',0)); ys=np.where(s.lab.any(1))[0]; s.labrows=(max(0,int(ys[0])-90),min(H,int(ys[-1])+90)); s.labfull=np.clip(cv2.resize(blurq(cv2.resize(s.lab.astype(F)/255,(QW,QH),interpolation=cv2.INTER_AREA),46)*6.,(W,H),interpolation=cv2.INTER_LINEAR),0,1)[s.labrows[0]:s.labrows[1]]
        s.g1,s.g2,s.g3=Grain(.8,3),Grain(.75,9),Grain(0,21)
        s.stars=[starfield(5+s.rng%7,int(5200*K.get('stars',1))),starfield(55+s.rng%5,int(2600*K.get('stars',1)))] if K.get('stars',1)>0 else None
        Y,X=np.mgrid[0:H,0:W].astype(F); v=1-.30*np.clip(((X-540)/700)**2+((Y-960)/1240)**2,0,1.6)**1.4; s.vig=np.ascontiguousarray((v*(1-K.get('foot',.62)*smooth(1290,1860,Y))).astype(F))
        s.theta=np.arctan2(yy-s.ly,xx-s.lx)
        # how far the ayah has been recited, 0..1, smoothed
        ks=[(k[0],(i+k[1])/len(s.words)) for i,w in enumerate(s.words) for k in w['voice']]; t=np.arange(0,s.T+1,1/60); p=np.interp(t,[k[0] for k in ks],[k[1] for k in ks]); s.prog=(t,cv2.GaussianBlur(p[None].astype(F),(0,0),14)[0])
        s.motion=s.watermv=None
        if K.get('motion'): s.motion=s.load_motion(f"{pk}/{K['motion']['file']}",K['motion'])
        if K.get('water'): s.watermv=s.load_motion(f"{pk}/{K['water']['file']}",K['water'])
        s.buf=[np.empty((H,W,3),F),np.empty((QH,QW,3),F),np.empty((H,W,3),F),np.empty((QH,QW,3),F),np.empty((H,W,3),np.uint8)]
    def load_motion(s,f,m):
        raw=f"/tmp/motion-{hashlib.md5((os.path.abspath(f)+str(os.path.getsize(f))).encode()).hexdigest()[:10]}.raw"; w,h=m['size']
        if not os.path.exists(raw):
            t=raw+f'.{os.getpid()}'; subprocess.run(['ffmpeg','-y','-v','error','-i',f,'-pix_fmt','gray','-f','rawvideo',t],check=True); os.replace(t,raw)
        return np.memmap(raw,np.uint8,'r').reshape(-1,h,w)
    def cam(s,t,k,tb=0.,depth=1.):
        go=lambda u: keys(u,[[0,0],[s.tc+.4,1],[s.T-LOOP/FPS,1.0]]); z=1+s.K.get('push',.05)*depth*(go(t)*(1-k)+go(max(tb,0))*k); cx,cy=s.K.get('pivot',[s.lx,min(s.ly,1300)]); return z,cx,cy
    def warp(s,im,z,cx,cy,rect=None,interp=cv2.INTER_CUBIC,border=cv2.BORDER_REPLICATE):
        """canvas (or a piece of it: x, y, scale) -> picture"""
        x0,y0,sc=rect or (0,0,1.); M=np.array([[z*sc,0,cx+(x0-OX-cx)*z],[0,z*sc,cy+(y0-OY-cy)*z]],np.float64)
        if sc!=1: M[0,2]+=.5*z*sc-.5; M[1,2]+=.5*z*sc-.5
        return cv2.warpAffine(im,M,(W,H),flags=interp,borderMode=border)
    def lettering(s,t):
        lit=np.zeros((H,W),np.uint8); nib=np.zeros((H,W),np.uint8)
        for w in s.words:
            ks=w['voice']; T=[k[0] for k in ks]
            if t<T[0]-.02: continue
            e=w['ink'][1]+35-np.interp(t,T,[k[1] for k in ks])*(w['ink'][1]-w['ink'][0]+70); h,v=w['m'].shape; x=np.arange(w['x'],w['x']+v,dtype=F)
            col=smooth(e-35,e+35,x).astype(F); a=1-float(smooth(T[-1],T[-1]+.45,t)); y0,x0=w['y'],w['x']
            sl=lit[y0:y0+h,x0:x0+v]; np.maximum(sl,cv2.multiply(w['m'],np.broadcast_to((col*255).astype(np.uint8),(h,v)).copy(),scale=1/255),out=sl)
            if a>0: g=np.exp(-((x-e-14)/38.5)**2)*a; sn=nib[y0:y0+h,x0:x0+v]; np.maximum(sn,cv2.multiply(w['m'],np.broadcast_to((g*255).astype(np.uint8),(h,v)).copy(),scale=1/255),out=sn)
        return lit,nib
    def picture(s,n,k=0.,nx=None):
        """frame n of the film. k: how far it has turned into the start of the next round (the loop); nx: which frame of that start it meets"""
        K,t,T=s.K,n/FPS,s.T; nb=n-s.N if nx is None else nx; tb=nb/FPS; p2=float(np.interp(max(tb,0),*s.prog)); S,litq,out,hot,final=s.buf; p=float(np.interp(t,*s.prog)); e2=lambda a,b: mix(a,b,k)
        pre=.34+.16*float(np.clip((s.tv-7)/9,0,1)); up=lambda x: s.floor+(1-s.floor)*x; D=up(pre*p**1.25+(1-pre)*float(smooth(s.tc-.15,s.tc+1.75,t)))*(1-k)+up(pre*p2**1.25)*k
        bl=1-np.exp(-max(t-s.tc,0)/.42); A=(K.get('pre',.16)*p+(K.get('aura',.95)-K.get('pre',.16)*p)*bl)*(1-k)**1.5
        r0,r1=K.get('radius',[26,330]); RAD=(r0+(r1*.30-r0)*p*K.get('pregrow',.8)+(r1-r1*.30*p*K.get('pregrow',.8))*(1-np.exp(-max(t-s.tc,0)/.62)))*(1-.45*k)
        if s.moon: A=max(A,mix(K.get('moonnight',.34),K.get('moonnight',.34),k)); RAD=max(RAD,r0)
        # ---- one field of light: 0 = deepest night, 1 = the source
        q=np.clip(yy/s.hz,0,1.12); side=((xx-s.lx)/540)**2; n0,n1,n2=K.get('night',[.095,.40,2.2]); d0,d1,d2,d3=K.get('day',[.19,.66,2.3,.10])
        nt=n0+n1*q**n2; dw=d0+(d1-d3*side)*q**d2
        w=drift(NOISE,1500,1500,t*7,-t*4.5); w2=drift(NOISE,620,620,-t*11,t*6)
        if k>0: w=mix(w,drift(NOISE,1500,1500,tb*7,-tb*4.5),k)
        z,cx,cy=s.cam(t,k,tb); lx,ly=cx+(s.lx-cx)*z,cy+(s.ly-cy)*z
        if K.get('rise'): u=np.clip(.62*p+.38*float(smooth(s.tc-.2,s.tc+1.7,t)),0,1)*(1-k); ly=cy+(mix(K['rise'][0],K['rise'][1],u)-cy)*z
        base=nt+(dw-nt)*D+K.get('uneven',.022)*w*np.minimum(q*1.3,1); dx,dy=xx-lx,(yy-ly)*1.06; d=np.sqrt(dx*dx+dy*dy)*(1+.05*w+.035*w2)
        b=A*np.exp(-(d/max(RAD,1))**K.get('falloff',1.35))
        if K.get('rays'):   # shafts of light through whatever stands before the source
            a=(s.theta/np.pi*3.2*64).astype(F); ry=cv2.remap(NOISE2,((a*4+t*3)%512).astype(F),np.full_like(a,40+t*2),cv2.INTER_LINEAR,borderMode=cv2.BORDER_WRAP); b=b+K['rays']*A*np.clip(ry,-.4,2)*np.exp(-d/(RAD*2.1+60))*np.clip(d/90,0,1)*(yy<ly+80)
        f=1-(1-base)*(1-np.clip(b,0,1)); f=np.ascontiguousarray((f-s.shade*np.clip(f-.46,0,1)*K.get('text_hold',.62)).astype(F))   # the light stays lower behind the letters
        sk=np.ascontiguousarray(s.warp(s.sky,z,cx,cy)); land=np.ascontiguousarray(s.warp(s.land,z,cx,cy)); far=None if s.far is None else np.ascontiguousarray(s.warp(s.far,z,cx,cy)); water=None if s.water is None else np.ascontiguousarray(s.warp(s.water,z,cx,cy,interp=cv2.INTER_LINEAR))
        # ---- real motion: clouds in the sky, light on the water, mist in the valleys
        def moving(film,m):
            M=len(film); o=m.get('start',0)+s.rng*37; fr=film[int(o+n)%M]
            if k>0: fr=cv2.addWeighted(np.ascontiguousarray(fr),1-k,np.ascontiguousarray(film[int(o+nb)%M]),k,0)
            return np.ascontiguousarray(s.warp(np.ascontiguousarray(fr),z,cx,cy,rect=m['rect'],interp=cv2.INTER_LINEAR if m['rect'][2]<=1.05 else cv2.INTER_CUBIC))
        cloud=None; mv=moving(s.watermv,K['water']) if s.watermv is not None else None
        if K.get('cloud'):
            cloud=moving(s.motion,K['motion']) if s.motion is not None else np.ascontiguousarray(s.warp(s.cloudstill,1+(z-1)*.4,cx,cy)); c0,c1=K['cloud']['gain']; y0,y1=K['cloud']['fade']; ck=np.ascontiguousarray((smooth(y0,y1,yy)*(1-.75*s.shade)).astype(F)); cg=mix(c0,c1,D)
        st=None
        if s.stars is not None:
            a=np.deg2rad(.16*(t-s.T*.5)); zz=1+(z-1)*.3; c_,s_=np.cos(a)*zz,np.sin(a)*zz; px,py=1500,-300
            def field(im,ox,oy): M=np.array([[c_,-s_,px-c_*(px+ox)+s_*(py+oy)],[s_,c_,py-s_*(px+ox)-c_*(py+oy)]]); return cv2.warpAffine(im,M,(W,H),flags=cv2.INTER_LINEAR,borderMode=cv2.BORDER_CONSTANT)
            st=np.ascontiguousarray(cv2.addWeighted(field(s.stars[0],600,190),.92,field(s.stars[1],600,190),.55+.35*np.sin(t*2.1),0))
            sg=K.get('starlight',1.)*mix(mix(1.,.72,p)*mix(1,.22,float(smooth(s.tc-.2,s.tc+1.6,t))),1.,k)
        C.sky(P(f),P(sk),P(cloud),c_f(cg if cloud is not None else 0),P(ck) if cloud is not None else None,P(st),c_f(sg if st is not None else 0),P(s.shade),c_f(K.get('text_shade',.14)*(.3+.7*D)),s.g1.at(n//2),c_i(W+256),c_f(.008),c_f(.024),P(s.lut),P(s.starc),P(S),P(litq))
        # ---- the land under it
        lg=mix(K.get('land',[.5,1.05,1.3])[0],K.get('land',[.5,1.05,1.3])[1],float(np.clip(.55*D+.45*p*(1-k),0,1))); u=np.arange(1024)/1023; tone=np.clip(np.clip(u*lg,0,1.25)**K.get('land',[.5,1.05,1.3])[2],0,1); ti=s.tn*(1-D)+s.td*D
        c=tone[:,None]*ti[None]+K.get('lift',.012)*s.lut[700][None]; m=c.max(1,keepdims=True); m2=np.where(m>.78,.78+.22*(1-np.exp(-(m-.78)/.22)),m); toneL=np.ascontiguousarray(np.clip(c*(m2/np.maximum(m,1e-4)),0,1).astype(F))   # bright land keeps its hue instead of clipping one colour after another
        wr=np.ascontiguousarray(((blurq(litq,9)*K.get('wrap',[.30,.32])[0]+blurq(litq,44)*K.get('wrap',[.30,.32])[1])*(.3+.7*D)).astype(F)); mist=mistf=None
        if K.get('mist'):
            # a bank of mist the land stands in: its top edge billows, it takes the light of the sky behind it and darkens downwards
            mi=K['mist']; a=drift(NOISE2,1100,300,t*8,t*1.0); a2=drift(NOISE,1500,520,-t*5,0)
            if k>0: a=mix(a,drift(NOISE2,1100,300,tb*8,tb*1.0),k); a2=mix(a2,drift(NOISE,1500,520,-tb*5,0),k)
            bill=mi['h']*(.30*a+.42*a2)*mi.get('calm',1.); u=np.clip((yy+bill-mi['y'])/mi['h'],0,1.6); mist=np.ascontiguousarray((mi.get('amount',.96)*(1-np.exp(-2.6*u*u))).astype(F))
            hzr=f[min(QH-1,int(s.hz/4)-2)][None]; down=np.clip((yy-mi['y'])/mi.get('depth',520),0,1.4)
            mistf=np.ascontiguousarray((hzr*mi.get('light',.80)*(1-.78*smooth(0,1.05,down))+.030*(a+.6*a2)*(1-.6*np.clip(down,0,1))+.02).astype(F))
        if K.get('sand'):   # wind over the dune: thin veils of sand that run along it and catch the light
            sa=K['sand']; a=drift(NOISE2,1500,70,-t*150,t*5); a2=drift(NOISE2,2600,210,-t*62,0)
            if k>0: a=mix(a,drift(NOISE2,1500,70,-tb*150,tb*5),k); a2=mix(a2,drift(NOISE2,2600,210,-tb*62,0),k)
            crest=ly+26+.00052*(xx-lx)**2; band=np.exp(-((yy-crest-sa.get('drop',60))/sa.get('h',95))**2); mist=np.ascontiguousarray((sa.get('amount',.42)*band*np.clip(.34*a+.42*a2+.02,0,1)*(.35+.65*D)).astype(F))
            mistf=np.ascontiguousarray((f[min(QH-1,int(s.hz/4)-2)][None]*.92+.05).astype(F)*np.ones_like(yy))
        seaf=seak=None
        if K.get('sea'):
            w0,w1,wg=K['sea']['night']; v0,v1,vg=K['sea']['day']; q=np.clip(.35*p*(1-k)+.65*max(D,bl*(1-k)),0,1) ; v=np.arange(256)/255.; seaf=np.ascontiguousarray((mix(w0,v0,q)+mix(w1,v1,q)*v**mix(wg,vg,q)).astype(F))
            sg_=K['sea'].get('path',240)*(1+np.clip((yy-s.hz)/500,0,2)); seak=np.ascontiguousarray((K['sea'].get('side',.62)+(1-K['sea'].get('side',.62))*np.exp(-((xx-lx)/sg_)**2)*mix(.8,1.12,q)).astype(F))
        C.ground(P(S),P(sk),P(land),P(toneL),P(far),P(f),P(water) if seaf is not None else None,P(mv),P(seaf),P(seak),P(wr),P(mist),P(mistf),P(s.lut),P(out),c_f(.62),P(hot))
        if K.get('mirror'):
            m=K['mirror']; yw=int(round(cy+(m['line']-cy)*z)); rp=drift(NOISE2,m.get('sx',760),m.get('sy',46),t*5,-t*16)
            if k>0: rp=mix(rp,drift(NOISE2,m.get('sx',760),m.get('sy',46),tb*5,-tb*16),k)
            rp=np.ascontiguousarray(rp.astype(F)); C.mirror(P(out),P(water),c_i(yw),P(rp),c_f(m.get('amp',9)),c_f(m.get('dim',.72)),None)
        if K.get('disc'):   # the disc itself
            r=K.get('disc',30)*z; o=np.ascontiguousarray(out); y0,y1,x0,x1=int(ly-r-4),int(ly+r+5),int(lx-r-4),int(lx+r+5); Y,X=np.mgrid[y0:y1,x0:x1].astype(F); a=(np.clip((r-np.sqrt((X-lx)**2+(Y-ly)**2))/(1.4+r*.02)+.5,0,1)*(sk[y0:y1,x0:x1]/255.)*(mix(.80,1.,min(1,A)) if s.moon else mix(.55,1.,min(1,A))))[...,None]; o[y0:y1,x0:x1]=o[y0:y1,x0:x1]*(1-a)+s.lut[int((mix(.90,1.,min(1,A)) if s.moon else mix(.74,1.,min(1,A)))*4095)]*a
        # ---- lens, lettering, film
        lit,nib=s.lettering(t)
        if k>0: lit=cv2.convertScaleAbs(lit,alpha=1-k); nib=cv2.convertScaleAbs(nib,alpha=1-k)
        if nx is not None and nx>=0: l2,n2=s.lettering(tb); lit=np.maximum(lit,l2); nib=np.maximum(nib,n2)   # the voice has already begun
        lq=cv2.resize(lit,(QW,QH),interpolation=cv2.INTER_AREA).astype(F)/255; nq=cv2.resize(nib,(QW,QH),interpolation=cv2.INTER_AREA).astype(F)/255
        la=keys(t,[[s.tv+.15,0],[s.tv+.95,.92]])*(1-k); glow=np.ascontiguousarray(((blurq(lq,7)*.20+blurq(lq,30)*.42+blurq(nq,8)*.8+blurq(nq,30)*1.2)[...,None]*s.glowc).astype(F)); hal=np.ascontiguousarray((blurq(hot,26)*s.halc*.62).astype(F))
        vig=s.vig
        if la>0: r0,r1=s.labrows; vig=s.vig.copy(); vig[r0:r1]*=1-K.get('label_shade',.50)*la*s.labfull
        y1=min(s.ly,s.words[-1]['box'][1]+120); C.finish(P(out),P(hal),P(glow),P(vig),P(s.all),P(np.ascontiguousarray(lit)),P(np.ascontiguousarray(nib)),c_f(K.get('ghost',.42)+(.16 if s.quick else 0)),P(s.ghostc),P(s.cream),P(s.gold),c_f(y1-560),c_f(y1),c_f(D),P(s.lab),c_f(la),s.g2.at(n//2),c_i(W+256),c_f(.036),s.g3.at(n),P(final))
        return final
    def frame(s,n):
        cut=s.N-LOOP
        if s.quick: o=n-s.lead; return s.picture(o) if n>=OPEN else s.picture(cut+n,float(smooth(-1,OPEN,n)),o)   # the light goes down while the voice is already reading
        return s.picture(n,float(smooth(cut-1,s.N,n)) if n>=cut else 0.)
if __name__=='__main__':
    cmd,job=sys.argv[1:3]; t0=time.time(); s=Scene(job)
    if cmd=='still':
        for a in sys.argv[3:]:
            n=int(a) if '.' not in a else int(float(a)*FPS); t1=time.time(); cv2.imwrite(f'{job}/s_{n:04d}.png',s.frame(n)[...,::-1]); print('still',n,f'{time.time()-t1:.2f}s (start {t1-t0:.1f}s)'); t0=t1
    elif cmd=='part':
        a,b,out=int(sys.argv[3]),int(sys.argv[4]),sys.argv[5]
        p=subprocess.Popen(['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-c:v','libx264','-crf',os.environ.get('CRF','12'),'-preset','veryfast','-tune','grain','-bf','0','-x264-params','keyint=60:colorprim=bt709:transfer=bt709:colormatrix=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',out+'.tmp.mp4'],stdin=subprocess.PIPE); t1=time.time()
        for n in range(a,b):
            p.stdin.write(s.frame(n).tobytes())
            if (n-a)%50==49: print(n+1,f'{(time.time()-t1)/(n-a+1):.2f} s/frame',flush=True)
        p.stdin.close()
        if p.wait(): raise SystemExit('ffmpeg failed')
        os.replace(out+'.tmp.mp4',out)
