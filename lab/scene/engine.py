"""Scene engine: one short ayah over a real landscape.
The sky keeps its real stars, but its light is a designed, grainy gradient that rises with the recitation from behind the peak;
the ayah waits unlit in the night, and the voice lights it letter by letter.
   python3 engine.py still 0 60 162              ->  /tmp/s_<n>.png
   python3 engine.py part <first> <last> out.mp4 ->  frames first..last-1 (silent)
"""
import sys, json, subprocess, os, time
import numpy as np, cv2
cv2.setNumThreads(1)
C=json.load(open(os.environ.get('SCENE','scene.json')))
F=np.float32
W,H=1080,1920; SW,SH=1620,2160; FPS=30
N=C['frames']; F0=C['first']; LOOP=C['loop']
AX,AY=C['apex_src']; TX,TY=C['apex']          # the summit in the clip, and where it sits in the picture
Z0=H/SH
def smooth(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def keys(t,ks):
    """eased keyframes [[t,v],...]"""
    if t<=ks[0][0]: return ks[0][1]
    for (a,va),(b,vb) in zip(ks,ks[1:]):
        if t<=b: s=(t-a)/(b-a); return va+(vb-va)*s*s*(3-2*s)
    return ks[-1][1]
def bloom(t,b):  # an exhale: fast at first, then slower and slower
    return 0.0 if t<=b['at'] else b['to']*(1-np.exp(-(t-b['at'])/b['tau']))

# ---- colour ramp, mixed in OKLab so it never goes grey between two colours
s2l=lambda c: np.where(c<=.04045,c/12.92,((c+.055)/1.055)**2.4)
def l2s(c): c=np.clip(c,0,1); return np.where(c<=.0031308,c*12.92,1.055*c**(1/2.4)-.055)
M1=np.array([[.4122214708,.5363325363,.0514459929],[.2119034982,.6806995451,.1073969566],[.0883024619,.2817188376,.6299787005]])
M2=np.array([[.2104542553,.7936177850,-.0040720468],[1.9779984951,-2.4285922050,.4505937099],[.0259040371,.7827717662,-.8086757660]])
def ramp(stops,n=4096):
    u=np.array([s[0] for s in stops]); rgb=np.array([[int(s[1][i:i+2],16)/255 for i in (1,3,5)] for s in stops])
    lab=(np.cbrt(s2l(rgb)@M1.T))@M2.T
    x=np.linspace(0,1,n); L=np.stack([np.interp(x,u,lab[:,k]) for k in range(3)],1)
    k=np.hanning(int(n*.09)); k/=k.sum(); p=len(k)//2
    L=np.stack([np.convolve(np.pad(L[:,j],p,mode='edge'),k,'same')[p:-p] for j in range(3)],1)
    return l2s(((L@np.linalg.inv(M2).T)**3)@np.linalg.inv(M1).T).astype(F)
R=ramp(C['ramp'])
paint=lambda f: R[(np.clip(f,0,1)*4095).astype(np.uint16)]
rgb=lambda h: np.array([int(h[i:i+2],16)/255 for i in (1,3,5)],F)

yy,xx=np.mgrid[0:H,0:W].astype(F); yq,xq=yy[2::4,2::4],xx[2::4,2::4]
up=lambda q: cv2.resize(q,(W,H),interpolation=cv2.INTER_CUBIC)
def fbm(size,oct=3,seed=1):
    r=np.random.default_rng(seed); out=np.zeros((size,size),F); a=1
    for o in range(oct):
        g=r.standard_normal((4*2**o,4*2**o)).astype(F); g=np.pad(g,2,mode='wrap')
        u=((np.arange(size)+.5)/(size/(4*2**o))+1.5).astype(F); mx,my=np.meshgrid(u,u); out+=a*cv2.remap(g,mx,my,cv2.INTER_CUBIC); a*=.5
    return out/out.std()
NOISE=fbm(1024,3,7)
drift=lambda scale,dx,dy: up(cv2.remap(NOISE,((xq/scale*1024+dx)%1024).astype(F),((yq/scale*1024+dy)%1024).astype(F),cv2.INTER_LINEAR,borderMode=cv2.BORDER_WRAP))
_g={}
def grain(n,sig,seed):
    """film grain: a few drawn fields, shifted and flipped so none is seen twice in a row"""
    if (sig,seed) not in _g:
        r=np.random.default_rng(seed); L=[]
        for _ in range(4):
            g=r.standard_normal((H+256,W+256),dtype=F); g=cv2.GaussianBlur(g,(0,0),sig) if sig>0 else g; L.append(g/g.std())
        _g[(sig,seed)]=L
    r=np.random.default_rng(seed*7919+n); g=_g[(sig,seed)][int(r.integers(4))]; a,b=r.integers(0,256,2)
    g=g[a:a+H,b:b+W]; fx,fy=r.integers(0,2,2)
    return g[::-1 if fy else 1, ::-1 if fx else 1]

def warpM(t):
    z=Z0*(1+C['push']*keys(t,C['camera'])); return np.array([[z,0,TX-AX*z],[0,z,TY-AY*z]],F)
warp=lambda img,M: cv2.warpAffine(img,M,(W,H),flags=cv2.INTER_CUBIC,borderMode=cv2.BORDER_REPLICATE)
SKY=cv2.imread('sky.png',cv2.IMREAD_UNCHANGED).astype(F)/65535
SKYIN=cv2.erode(SKY,np.ones((19,19),np.uint8))
NEAR=cv2.imread('near.png',cv2.IMREAD_UNCHANGED).astype(F)/65535
LUM=np.array([.2126,.7152,.0722],F)
lum=lambda a: a@LUM
def blur(a,s):  # wide blurs at a quarter of the size
    if s<6: return cv2.GaussianBlur(a,(0,0),s)
    q=cv2.resize(a,(W//4,H//4),interpolation=cv2.INTER_AREA); return cv2.resize(cv2.GaussianBlur(q,(0,0),s/4),(W,H),interpolation=cv2.INTER_LINEAR)
screen=lambda a,b: 1-(1-a)*(1-np.minimum(b,1))

def plates():
    """the mountain without the moving lights: a running median, small, so the climber's lamp can be told apart"""
    p='/tmp/plate2.npy'
    if not os.path.exists(p):
        raw=subprocess.run(['ffmpeg','-v','error','-i',C['clip'],'-vf','scale=810:1080:flags=area','-pix_fmt','gray16le','-f','rawvideo','-'],capture_output=True).stdout
        a=np.frombuffer(raw,'<u2').reshape(-1,1080,810)[:,560:]; out=np.zeros_like(a)
        for i in range(len(a)): lo=max(0,min(i-14,len(a)-29)); out[i]=np.median(a[lo:lo+29:2],axis=0)
        np.save(p,out)
    return np.load(p,mmap_mode='r')
PLATE=plates()
def lampmap():
    p='/tmp/lampmap.npy'
    if not os.path.exists(p):
        raw=subprocess.run(['ffmpeg','-v','error','-i',C['clip'],'-vf','scale=810:1080:flags=area','-pix_fmt','gray16le','-f','rawvideo','-'],capture_output=True).stdout
        a=np.frombuffer(raw,'<u2').reshape(-1,1080,810)[:260,560:].astype(F)/65535; o=np.maximum(a-PLATE[:260].astype(F)/65535-.045,0)
        g=np.exp(-.5*(np.arange(-7,8)/2.6)**2); g/=g.sum(); out=np.zeros_like(o)
        for j,w in zip(range(-7,8),g): out+=w*o[np.clip(np.arange(260)+j,0,259)]
        np.save(p,out.astype(np.float16))
    return np.load(p,mmap_mode='r')
OVER=lampmap()
LAMP={int(k):v for k,v in json.load(open('lamp.json')).items()} if os.path.exists('lamp.json') else {}

# ---- the clip, and its stars (what is brighter than the sky around it, and still there in the next frame: no plane trails)
def read(first,count):
    p=subprocess.Popen(['ffmpeg','-v','error','-ss',f'{max(first,0)/25:.4f}','-i',C['clip'],'-frames:v',str(count),'-pix_fmt','rgb48le','-f','rawvideo','-'],stdout=subprocess.PIPE)
    for _ in range(count):
        b=p.stdout.read(SW*SH*6)
        if len(b)<SW*SH*6: break
        yield np.frombuffer(b,'<u2').reshape(SH,SW,3).astype(F)/65535
    p.kill()
def stars(src):
    s=src[:1320].max(2); return np.maximum(s-cv2.GaussianBlur(s,(0,0),5)-C['star_cut'],0)
K9=cv2.getStructuringElement(cv2.MORPH_ELLIPSE,(9,9))
def steady(a,b,c):
    o=np.zeros((SH,SW),F); o[:1320]=np.minimum(b,cv2.dilate(np.maximum(a,c),K9)); return o*SKYIN

# ---- the ayah
WORDS=C['words']
for i,w in enumerate(WORDS):
    m=cv2.imread(f'text/w{i}.png',0).astype(F)/255; ys,xs=np.where(m>.05); w['m']=m; w['x0'],w['x1']=xs.min(),xs.max()+1
ALL=np.max([w['m'] for w in WORDS],0) if WORDS else np.zeros((H,W),F)
SHADE=np.clip(blur(ALL,26)*1.7+blur(ALL,70)*1.1,0,1)
LABELS=[(np.clip(cv2.imread(f'text/l{i}.png',0).astype(F)/255*l.get('gain',1),0,1),l) for i,l in enumerate(C.get('labels',[]))]
TOCREAM,TOGOLD,GHOST=rgb(C['cream']),rgb(C['gold']),rgb(C['ghost_color'])
def lettering(t):
    """how much of every letter is lit (0..1), and the bright nib where the voice is now"""
    lit=np.zeros((H,W),F); nib=np.zeros((H,W),F)
    for w in WORDS:
        ks=w['voice']; T=[k[0] for k in ks]; X=[k[1] for k in ks]
        if t<T[0]-.02: continue
        s=C['edge']; span=w['x1']-w['x0']
        e=w['x1']+s*.5-np.interp(t,T,X)*(span+s*1.0)
        col=smooth(e-s/2,e+s/2,xx[0])
        a=1-smooth(T[-1],T[-1]+.45,t)
        lit=np.maximum(lit,w['m']*col); nib+=w['m']*np.exp(-((xx[0]-e-s*.2)/(s*.55))**2)*a
    return lit,nib

def picture(n,src,st,k=0.0,src2=None,st2=None):
    """n = frame in the video; src = float rgb of the clip's frame F0+n; st = its stars.
    k (0..1), src2, st2: the end of the video drawing back into the night it starts with, so it loops without a seam"""
    t=n/FPS; T=N/FPS; M=warpM(t); raw=src
    if k>0: src=src*(1-k)+src2*k; st=st*(1-k)+st2*k
    im=warp(src,M); sky=np.clip(warp(SKY,M),0,1); near=np.clip(warp(NEAR,M),0,1); land=1-sky
    D=keys(t,C['dawn'])*(1-k); A=bloom(t,C['aura'])*(1-k)**1.5; RAD=(C['radius']['from']+bloom(t,C['radius']))*(1-.45*k)
    # ---- the light: one field, 0 = deepest night, 1 = the sun behind the summit
    hz=C['horizon']; p=np.clip(yy/hz,0,1.12); side=((xx-TX)/540)**2
    nt=C['night'][0]+C['night'][1]*p**C['night'][2]
    dw=C['day'][0]+(C['day'][1]-C['day'][3]*side)*p**C['day'][2]
    w=drift(1500,t*14,-t*9); w2=drift(620,-t*22,t*12)
    if k>0: w=w*(1-k)+drift(1500,(t-T)*14,-(t-T)*9)*k
    base=nt+(dw-nt)*D+(C['cloud']*w)*np.minimum(p*1.3,1)
    dx,dy=(xx-TX),(yy-(TY+C['sun_dy']))
    d=np.sqrt(dx*dx+(dy*1.06)**2)*(1+.05*w+.035*w2)
    b=A*np.exp(-(d/max(RAD,1))**C['falloff'])
    f=1-(1-base)*(1-b)
    f=f-C['text_shade']*SHADE*(.3+.7*D)
    f=f+grain(n//C['grain_hold'],C['grain_size'],3)*(C['grain_field'][0]+C['grain_field'][1]*np.clip(f*(1-f)*4,0,1))
    S=paint(f)
    # ---- the real stars
    s=np.clip(warp(st,M)*C['star_gain'],0,1)*np.clip(1.15-f*1.5,0,1)*(keys(t,C['stars'])*(1-k)+k)*(1-.62*SHADE)
    S=screen(S,s[...,None]*np.array([1,.97,.92],F)+blur(s,2.4)[...,None]*np.array([.62,.55,.72],F))
    # ---- the land: dark and cool at night, its own warm rock at dawn
    i=F0+n; rest=np.zeros((1080,810),F); rest[560:]=PLATE[i].astype(F)/65535; q=cv2.resize(lum(raw),(810,1080),interpolation=cv2.INTER_AREA)
    over=np.maximum(q-rest-.045,0); over[:560]=0; low=smooth(1770,1840,np.arange(1080)*2)[:,None].astype(F); off=np.maximum(low,C['patch_dim'])
    # lamps down in the valley are put out (they only pull the eye away); the one that climbs stays
    dim=warp(cv2.resize(np.where((q>1e-3)&(over>0),(rest*off+q*(1-off))/np.maximum(q,1e-3),1).astype(F),(SW,SH),interpolation=cv2.INTER_LINEAR),M)
    im=im*np.where(near>.5,np.clip(dim,0,1),1)[...,None]
    L=lum(im); lg=keys(t,C['land_gain'])*(1-k)+C['land_gain'][0][1]*k; L2=np.clip(L*lg,0,1)**C['land_gamma']
    tint=np.array(C['tint_night'],F)*(1-D)+np.array(C['tint_day'],F)*D
    G=np.clip(L2[...,None]*tint+(im-L[...,None])*lg*C['land_chroma']*(.25+.75*D),0,1)
    # the ranges far behind: their real shapes, in the colours of the sky they stand in
    q=im[int(hz)-150:int(hz)-60:6,60:1020:12]; skyL=max(.05,float(np.median(lum(q))))
    fr=np.clip(L/skyL,0,1.15); fh=np.clip(nt+(dw-nt)*D+b*.75,0,1)*np.clip(.55+.42*fr,0,1)-.02
    far=paint(fh)*np.clip(.35+.7*fr,0,1.05)[...,None]; G=G*near[...,None]+far*(1-near)[...,None]
    # light spilling over the ridge
    lit=S*sky[...,None]; G=screen(G,(blur(lit,9)*C['wrap'][0]+blur(lit,44)*C['wrap'][1])*(.3+.7*D))
    # ---- the climber's lamp: whatever is brighter than the resting mountain
    over=np.zeros((1080,810),F)
    if i<len(OVER): over[560:]=OVER[i].astype(F)
    over=over*(1-low); en=float(over.sum()); over*=min(1,(C['lamp_even']/max(en,1e-3))**.6)   # near or far, the lamp stays a small lamp
    lamp=np.clip(warp(cv2.resize(over,(SW,SH),interpolation=cv2.INTER_LINEAR),M)*near*keys(t,C['lamp']),0,1)*(1-k)
    G=screen(G,lamp[...,None]*np.array([1,.90,.70],F)*1.5+(blur(lamp,9)*1.6+blur(lamp,30)*2.4)[...,None]*np.array([1,.78,.46],F))
    if i in LAMP and k==0:   # the lamp itself, on the path measured in the footage
        x,y,v=LAMP[i]; cx,cy=M@np.array([x,y,1]); r=np.sqrt((xx-cx)**2+(yy-cy)**2); v*=smooth(84,96,i)*C['lamp_point']*(1-min(1,keys(t,C['flare']['level'])))
        G=screen(G,(v*(np.exp(-(r/4.2)**2)+.42*np.exp(-(r/15)**1.6)+.16*np.exp(-(r/52)**1.4)))[...,None]*np.array([1,.86,.60],F))
    out=S*sky[...,None]+G*land[...,None]
    # ---- the moment he reaches the top: his lamp flares, and from there the light opens
    fl=C['flare']; a=keys(t,fl['level'])
    if a>0:
        p0=LAMP.get(i,LAMP[max(LAMP)]); cx,cy=M@np.array([p0[0],p0[1],1]); r=np.sqrt((xx-cx)**2+(yy-cy)**2)
        out=screen(out,(a*(1.25*np.exp(-(r/7)**2)+.55*np.exp(-(r/26)**1.5)+.30*np.exp(-(r/95)**1.3)))[...,None]*np.array([1,.88,.66],F))
    # ---- lens: glow of the highlights, edges falling off, a dark foot for the captions
    out=screen(out,blur(np.maximum(out-.62,0),26)*np.array([1.0,.55,.32],F)*C['halation'])
    v=1-C['vignette']*np.clip(((xx-540)/700)**2+((yy-960)/1240)**2,0,1.6)**1.4
    out*=(v*(1-C['foot']*smooth(1290,1860,yy)))[...,None]
    # ---- the ayah: unlit in the dark, then lit by the voice; the light comes from below, so the letters warm toward the summit
    if WORDS and os.environ.get('NOTEXT')!='1':
        a=1-k; li,nib=lettering(t)
        gh=ALL*C['ghost']; li=li*a
        warm=np.clip((yy-430)/520,0,1)*D
        col=TOCREAM*(1-warm[...,None])+TOGOLD*warm[...,None]
        out=screen(out,(blur(li,7)*C['glow'][0]+blur(li,30)*C['glow'][1])[...,None]*np.array([1,.74,.48],F)+(blur(nib,8)*1.0+blur(nib,30)*1.5)[...,None]*np.array([1,.80,.52],F)*C['nib']*a)
        g=np.maximum(gh-li,0)[...,None]; out=out*(1-g)+GHOST*g
        l3=np.clip(li,0,1)[...,None]; out=out*(1-l3)+np.minimum(col+nib[...,None]*.25,1)*l3
    for m,l in LABELS:
        o=keys(t,l['fade'])*(1-k)
        if o>0: q=(m*o)[...,None]; out=out*(1-(blur(m,10)*o*.35)[...,None]); out=out*(1-q)+TOCREAM*q
    return out
def finish(out,n):
    L=np.clip(lum(out),0,1)
    out=out+(grain(n//C['grain_hold'],C['film_size'],9)*C['film']*(.25+.75*np.sqrt(L)*(1.25-L)))[...,None]
    dz=grain(n,0,21)*.29
    return np.clip(out*255+dz[...,None]+.5,0,255).astype(np.uint8)
def stream(a,b):
    """finished pictures a..b-1; over the last LOOP frames the light draws back into the night the video starts with"""
    cut=N-LOOP
    def seq(x,y):
        g=read(F0+x-1,y-x+2); buf=[next(g),next(g)]; ss=[stars(buf[0]),stars(buf[1])]
        for n in range(x,y):
            nx=next(g,None); s3=stars(nx) if nx is not None else ss[1]
            yield buf[1],steady(ss[0],ss[1],s3); buf=[buf[1],nx]; ss=[ss[1],s3]
    back=seq(max(a,cut)-N,b-N) if b>cut else None
    for n,(src,st) in zip(range(a,b),seq(a,b)):
        k=0.0
        if n>=cut: src2,st2=next(back); k=float(smooth(cut-1,N,n))
        yield n,finish(picture(n,src,st,k,*((src2,st2) if k>0 else ())),n)
if __name__=='__main__':
    if sys.argv[1]=='still':
        for n in map(int,sys.argv[2:]):
            t0=time.time()
            for _,o in stream(n,n+1): cv2.imwrite(f'/tmp/s_{n}.png',o[...,::-1]); print('still',n,f'{time.time()-t0:.1f}s')
    elif sys.argv[1]=='part':
        a,b,out=int(sys.argv[2]),int(sys.argv[3]),sys.argv[4]
        p=subprocess.Popen(['ffmpeg','-y','-v','error','-f','rawvideo','-pix_fmt','rgb24','-s',f'{W}x{H}','-r',str(FPS),'-i','-','-vf','scale=out_color_matrix=bt709:out_range=tv,format=yuv420p','-c:v','libx264','-crf',os.environ.get('CRF','15'),'-preset','medium','-tune','grain','-x264-params','keyint=60:colorprim=bt709:transfer=bt709:colormatrix=bt709','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',out],stdin=subprocess.PIPE)
        t0=time.time()
        for n,o in stream(a,b):
            p.stdin.write(o.tobytes())
            if (n-a)%20==19: print(n+1,f'{(time.time()-t0)/(n-a+1):.2f} s/frame',flush=True)
        p.stdin.close(); p.wait()
