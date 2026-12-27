"""Sets one short ayah as display lettering, by itself: breaks it into lines where the meaning allows, stretches letters with kashida
where the reciter stretches them (before a long vowel), staggers the lines, and gives every letter its place and its share of
the voice. Drawing and measuring are done by headless Chrome, so the shaping is the font's own.
   set_ayah(words, costs, voice, zone, light_x, ...) -> list of placed words {mask, x, y, voice: [[t, fraction lit], ...]}
"""
import json, subprocess, os, re, base64, tempfile, glob, shutil
import numpy as np, cv2
HERE=os.path.dirname(os.path.abspath(__file__)); ROOT=os.path.dirname(HERE)
FONT=f'{ROOT}/public/fonts/AMoshref-NaskhV2-Regular.otf'; LABEL=f'{ROOT}/public/fonts/TSHikayat-Light.ttf'
def chrome():
    c=[os.environ.get('CHROME_PATH')]+glob.glob('/opt/pw-browsers/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell')+glob.glob(f'{ROOT}/node_modules/.remotion/chrome-headless-shell/*/*/chrome-headless-shell')+[shutil.which(x) for x in ('google-chrome','chromium','chromium-browser')]
    for x in c:
        if x and os.path.exists(x): return x
    raise SystemExit('no Chrome found (set CHROME_PATH)')
def page(body,js,args,shot=None,bg='#000'):
    d=tempfile.mkdtemp(); f=f'{d}/p.html'
    open(f,'w').write(f"<!doctype html><meta charset=utf8><style>@font-face{{font-family:N;src:url('file://{FONT}')}}@font-face{{font-family:H;src:url('file://{LABEL}');font-weight:300 900}}html,body{{margin:0;background:{bg};overflow:hidden}}</style><body>{body}<script>const A={json.dumps(args,ensure_ascii=False)};{js}</script>")
    flags=['--no-sandbox','--headless','--disable-gpu','--allow-file-access-from-files','--hide-scrollbars','--virtual-time-budget=9000','--window-size=1080,1920']
    r=subprocess.run([chrome(),*flags,*( [f'--screenshot={shot}'] if shot else ['--dump-dom']),f'file://{f}'],capture_output=True,text=True,timeout=180)
    shutil.rmtree(d,ignore_errors=True)
    if shot: return cv2.imread(shot,0)
    m=re.search(r'<pre id="o">(.*?)</pre>',r.stdout,re.S)
    if not m: raise RuntimeError('chrome gave nothing back: '+r.stderr[-400:])
    return json.loads(m.group(1).replace('&amp;','&').replace('&lt;','<').replace('&gt;','>'))
OUT="const o=document.createElement('pre');o.id='o';o.textContent=JSON.stringify(R);document.body.appendChild(o)"

# ---- letters
MARK=r'[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08FF]'
bare=lambda w: re.sub(MARK,'',w)
NOJOIN=set('اأإآٱٲٳٵدذرزوؤةءىۀ'); ALEF=set('اأإآٱٲٳٵ'); T='\u0640'
STRETCHY=set('بتثنيىسشصضطظفقكله')
def clean(w):
    """the mushaf word as the brand font needs it, without the stop signs (they guide a reader; here the voice does)"""
    w=re.sub(r'[\u06D6-\u06DC\u06E9\u06DE]','',w).replace('\u0652','\u06DF').replace('\u06E4','')
    return re.sub('\u0640(?='+MARK+'*[\u0654\u0655\u06E7\u06E8])',T*3,w)
def clusters(w):
    """[(letter, marks, start, end)]: every letter with the marks on it (a tatweel already in the word belongs to the letter before it)"""
    out=[]
    for i,c in enumerate(w):
        if re.match(MARK,c) or c==T:
            if out: out[-1][1]+=c; out[-1][3]=i+1
        else: out.append([c,'',i,i+1])
    return out
FATHA,DAMMA,KASRA,SHADDA,SUKUN='\u064E','\u064F','\u0650','\u0651','\u06E1'
def is_madd(cl,j):
    """is letter j a long vowel (it stretches the letter before it)?"""
    c,m=cl[j][0],cl[j][1]
    if j==0 or any(x in m for x in (FATHA,DAMMA,KASRA,SHADDA,SUKUN,'\u06E2','\u06DF','\u06E0')): return False   # a circle over it: written, not read (أَنَا۠ ، قَالُواْ)
    p=cl[j-1][1]
    return (c in 'اى' and FATHA in p) or (c=='و' and DAMMA in p) or (c in 'يى' and KASRA in p) or (c=='ٱ' and False)
def is_leen(cl,j):
    """سَوۡفَ ، بَيۡت: the glide is drawn out a little too"""
    return j>0 and cl[j][0] in 'وي' and SUKUN in cl[j][1] and FATHA in cl[j-1][1]
def joints(w):
    """where this word may be stretched, best first: [(position in the string, score, letter index)]"""
    b=bare(w)
    if 'لله' in b or b in ('أنا','انا') or b in ('الم','المص','الر','المر','كهيعص','طه','طسم','طس','يس','حم','عسق'): return []
    cl=clusters(w); L=len(cl); out=[]
    if L<3: return []
    for j in range(L-1):
        c,n=cl[j][0],cl[j+1][0]
        if c in NOJOIN or (c=='ل' and n in ALEF) or (j==1 and cl[0][0]=='ا' and c=='ل'): continue
        if T in cl[j][1]: continue
        s=0.
        if is_madd(cl,j+1): s+=5+(1.2 if '\u0653' in cl[j+1][1] else 0)             # the voice stretches here
        if '\u06E0' in cl[j+1][1] or '\u06DF' in cl[j+1][1]: continue                       # never a stretch into a silent letter
        if '\u0670' in cl[j][1]: s+=4.4                                              # a small alef on the letter: long too
        if c in 'وي' and SUKUN in cl[j][1]: s+=2.2
        if n in 'وي' and SUKUN in cl[j+1][1] : s+=3.4                                # leen: سَوۡفَ ، بَيۡت
        if SHADDA in cl[j][1] and c in 'نم': s+=2.6                                  # ghunna
        if j==L-2: s+=2.2
        if c in STRETCHY: s+=1.0
        if j==0: s-=1.6 if L>3 else .4
        s+=j/L
        out.append((cl[j][3],s,j))
    out.sort(key=lambda x:-x[1]); return out
def stretched(w,at,k): return w[:at]+T*k+w[at:]
def pieces(t):
    """[(letter index, is it the kashida after that letter?, start, end)] of a stretched word"""
    out=[]; j=-1; i=0
    while i<len(t):
        m=re.match(T+'{4,}',t[i:])
        if m: out.append((j,True,i,i+m.end())); i+=m.end(); continue
        c=t[i]
        if re.match(MARK,c) or c==T:
            if out: out[-1]=(*out[-1][:3],i+1)
        else: j+=1; out.append((j,False,i,i+1))
        i+=1
    return out

# ---- how much of the voice each letter takes
def weights(w,stop=False):
    """relative length of every letter in measured recitation (murattal), before looking at the sound itself"""
    cl=clusters(w); L=len(cl); out=[]
    for j,(c,m,_,_) in enumerate(cl):
        if c=='ٱ' and j==0: v=.25                                                     # hamzat wasl, mostly silent
        elif c=='ل' and j==1 and cl[0][0]=='ٱ' and not re.search('['+FATHA+DAMMA+KASRA+SUKUN+SHADDA+']',m): v=.12  # assimilated lam
        elif '\u06DF' in m or '\u06E0' in m or (c in 'اوى' and not m and j and not is_madd(cl,j)): v=.05  # written, not pronounced
        elif is_madd(cl,j): v=1.55
        elif any(x in m for x in (FATHA,DAMMA,KASRA)): v=1.
        elif re.search('[\u064B-\u064D\u0657\u0656\u065E\u08F0-\u08F2]',m): v=1.6     # tanween
        elif is_leen(cl,j): v=1.15
        else: v=.7                                                                    # sakin
        if '\u0670' in m: v+=1.5 if c!='ى' else (0 if is_madd(cl,j) else .8)
        if '\u0653' in m and not (stop and j==L-1): v+=2.4 if j<L-1 else 1.6              # madd of four or five counts (not when he stops on it)
        if SHADDA in m: v+=1.0 if c in 'نم' else .55
        if c in '\u06E5\u06E6': v=1.4
        out.append(v)
    if stop and L>1:                                                                  # stopping: the last letter loses its vowel, the long vowel before it is held
        out[-1]=min(out[-1],.7) if not is_madd(cl,L-1) else out[-1]+.6
        if is_madd(cl,L-2) or '\u0670' in cl[L-2][1] or (cl[L-2][0] in 'وي' and SUKUN in cl[L-2][1]): out[-2]+=1.8
    return out

# ---- measuring and drawing (100 px = 1 em)
KS=[0,4,5,6,7,8,9,10,11,12]
SMALL=re.compile('^(.*\u0647[\u064B-\u0652\u06DF\u06E1]*)([\u06E5\u06E6]\u0653?)$')
def measure(texts):
    js="document.fonts.load('100px N').then(()=>{const c=document.createElement('canvas').getContext('2d');c.font='100px N';c.direction='rtl';c.textAlign='right';const R=A.map(t=>{const m=c.measureText(t);return [m.width,m.actualBoundingBoxLeft,m.actualBoundingBoxRight,m.actualBoundingBoxAscent,m.actualBoundingBoxDescent]});"+OUT+"})"
    return page('',js,texts)
PAD=60
def draw(items):
    """items: [(text, size)] -> [(mask, ink right edge offset, [cluster right/left edges in px from the right edge])]"""
    js="""document.fonts.load('100px N').then(()=>{const R=A.map(([t,s,cl])=>{const c=document.createElement('canvas'),x=c.getContext('2d');x.font=s+'px N';x.direction='rtl';x.textAlign='right';
const m=x.measureText(t);const L=Math.ceil(Math.max(m.width,m.actualBoundingBoxLeft))+%d,Rr=Math.ceil(Math.max(0,m.actualBoundingBoxRight))+%d,U=Math.ceil(m.actualBoundingBoxAscent)+%d,D=Math.ceil(m.actualBoundingBoxDescent)+%d;
c.width=L+Rr;c.height=U+D;x.fillStyle='#000';x.fillRect(0,0,c.width,c.height);x.font=s+'px N';x.direction='rtl';x.textAlign='right';x.fillStyle='#fff';const sm=t.match(/^(.*\u0647[\u064B-\u0652\u06DF\u06E1]*)([\u06E5\u06E6]\u0653?)$/);if(sm){const w0=x.measureText(sm[1]).width;x.fillText(sm[1],L,U);x.fillText(sm[2],L-w0+s*.13,U+s*.02)}else x.fillText(t,L,U);
const p=document.createElement('p');p.style.cssText=`position:absolute;right:0;top:300px;margin:0;white-space:pre;direction:rtl;font:${s}px N;line-height:2`;p.textContent=t;document.body.appendChild(p);
const n=p.firstChild,w=p.getBoundingClientRect().right,q=cl.map(([a,b])=>{const r=document.createRange();r.setStart(n,a);r.setEnd(n,b);const z=[...r.getClientRects()].filter(k=>k.width>0);return z.length?[w-Math.max(...z.map(k=>k.right)),w-Math.min(...z.map(k=>k.left))]:null});p.remove();
return {png:c.toDataURL('image/png').split(',')[1],L,U,q,w:m.width}});"""%(PAD,PAD,PAD,PAD)+OUT+"})"
    R=page('',js,[[t,s,[[a,b] for _,_,a,b in pieces(t)]] for t,s in items]); out=[]
    for r in R: out.append(dict(mask=cv2.imdecode(np.frombuffer(base64.b64decode(r['png']),np.uint8),0),L=r['L'],U=r['U'],q=r['q'],w=r['w']))
    return out

SPACE=.27  # em between two words of a line
SHAPES={1:['C'],2:['R','C'],3:['R','F','C'],4:['R','F','R','C'],5:['R','F','L','F','C'],6:['R','F','L','F','R','C'],7:['R','F','L','F','R','F','C']}
WIDE={1:[.62],2:[.74,.60],3:[.60,.96,.52],4:[.62,.96,.78,.50],5:[.64,.96,.80,.96,.50],6:[.66,.96,.82,.96,.80,.50],7:[.7,.96,.84,.96,.84,.96,.5]}
def lay_out(words,costs,zone,size_max=172,size_min=76):
    """lines, sizes and stretches. zone = (left, top, right, bottom) in px. words are already clean"""
    x0,y0,x1,y1=zone; Z=x1-x0; n=len(words)
    J=[joints(w)[:2] for w in words]; T0=[]; ix={}
    for i,w in enumerate(words):
        for q,(at,_,_) in enumerate(J[i] or [(len(w),0,0)]):
            for k in KS:
                t=stretched(w,at,k); ix[(i,q,k)]=len(T0); T0.append(t)
    M=measure(T0); W=lambda i,q,k: max(M[ix[(i,q,k)]][0],M[ix[(i,q,k)]][1])/100
    best=None
    for s in range(size_max,size_min-1,-4):
        Lmax=int((y1-y0)/(1.30*s)); wd=[W(i,0,0)*s for i in range(n)]
        for L in range(1,min(Lmax,n,7)+1):
            tgt=[t*Z for t in WIDE[L]]; INF=1e9; D=[[INF]*(n+1) for _ in range(L+1)]; P=[[0]*(n+1) for _ in range(L+1)]; D[0][0]=0
            for l in range(1,L+1):
                for e in range(l,n+1):
                    for b in range(l-1,e):
                        if D[l-1][b]>=INF: continue
                        w=sum(wd[b:e])+SPACE*s*(e-b-1)
                        if w>Z: continue
                        room=sum(1.5*s for i in range(b,e) if J[i])                      # what kashida can add
                        short=max(0,tgt[l-1]-(w+room))/Z; over=max(0,w-tgt[l-1]*1.12)/Z
                        c=D[l-1][b]+1.6*short+1.1*over+((costs[e-1]*1.3+(.45 if costs[e-1]>=.6 else 0)) if e<n else 0)+(.25 if e-b>4 else 0)
                        if c<D[l][e]: D[l][e]=c; P[l][e]=b
            if D[L][n]>=INF: continue
            c=D[L][n]+(size_max-s)/46+abs(L-min(7,max(2,round((n*1.0)**.5*1.45))))*.12+(.9 if L==1 and n>1 else 0)
            if best is None or c<best[0]:
                cuts=[]; e=n
                for l in range(L,0,-1): cuts.insert(0,(P[l][e],e)); e=P[l][e]
                best=(c,s,cuts)
    if best is None: raise ValueError('the ayah does not fit in the zone')
    _,s,cuts=best; L=len(cuts); K=[(0,0)]*n
    for l,(b,e) in enumerate(cuts):
        want=WIDE[L][l]*Z; g=SPACE*s*(e-b-1); width=lambda: sum(W(i,*K[i])*s for i in range(b,e))+g
        order=sorted([i for i in range(b,e) if J[i]],key=lambda i:-J[i][0][1]-(.8 if i==e-1 else 0))
        for lim in ((7,8,9) if e-b<=2 else (6,8)):
            for i in order:
                base=K[i]
                for k in [x for x in KS if x>=5 and x<=lim][::-1]:
                    if k<=K[i][1]: break
                    K[i]=(0,k)
                    if width()<=min(want*1.04,Z): break
                    K[i]=base
    return s,cuts,[stretched(w,J[i][K[i][0]][0],K[i][1]) if J[i] else w for i,w in enumerate(words)],[J[i][K[i][0]][2] if J[i] and K[i][1] else None for i in range(n)]
def compose(words,costs,zone,light_x=540,clear=16,**kw):
    """places every word: returns (size, [{mask,x,y,text,...}]) with x,y = top left of its mask in the 1080x1920 picture"""
    x0,y0,x1,y1=zone; words=[clean(w) for w in words]
    for attempt in range(8):
        s,cuts,txt,st=lay_out(words,costs,zone,**kw); G=draw([(t,s) for t in txt]); L=len(cuts); rows=[]
        for l,(b,e) in enumerate(cuts):
            xr=0; row=[]
            for i in range(b,e):
                g=G[i]; ys,xs=np.where(g['mask']>40); row.append(dict(i=i,right=xr,g=g,ink=(xs.min()-g['L'],xs.max()-g['L']),ys=(ys.min()-g['U'],ys.max()-g['U']))); xr-=max(g['w'],0)+SPACE*s
            # words of one line never touch: the white between their ink is at least a fifth of an em
            for a,c in zip(row,row[1:]):
                gap=(a['right']+a['ink'][0])-(c['right']+c['ink'][1]); need=.17*s-gap
                if need>0:
                    for z in row[row.index(c):]: z['right']-=need
            lo=min(r['right']+r['ink'][0] for r in row); hi=max(r['right']+r['ink'][1] for r in row); w=hi-lo; m=SHAPES[L][l]
            cx=float(np.clip(light_x,x0+w/2,x1-w/2)); X=x1-hi if m=='R' else x0-lo if m=='L' else cx-(lo+hi)/2 if m=='C' else (x0+x1)/2-(lo+hi)/2
            for r in row: r['right']+=X
            rows.append(row)
        # lines as close as their marks allow
        prof=[]; Y=0; ylist=[]
        for l,row in enumerate(rows):
            top=np.full(1200,1e9); bot=np.full(1200,-1e9)
            for r in row:
                m=r['g']['mask']; ys0=-r['g']['U']; off=int(round(r['right']-r['g']['L']))
                on=m>40; cols=np.where(on.any(0))[0]; t=on.argmax(0)+ys0; bt=m.shape[0]-1-on[::-1].argmax(0)+ys0
                for x in cols:
                    q=x+off+60
                    if 0<=q<1200: top[q]=min(top[q],t[x]); bot[q]=max(bot[q],bt[x])
            k=np.ones(2*int(clear*1.3)+1); top=-cv2.dilate((-top[None]).astype(np.float32),k[None].astype(np.uint8))[0]; 
            if l:
                need=np.max(np.where((prev>-1e8)&(top<1e8),prev-top,-1e9))+clear; Y+=float(np.clip(need,1.02*s,1.62*s)); 
            ylist.append(Y); prev=bot.copy(); prof.append((top,bot))
        up=min(r['ys'][0] for r in rows[0]); dn=ylist[-1]+max(r['ys'][1] for r in rows[-1]); H=dn-up
        if H<=y1-y0: break
        kw['size_max']=s-4
    else: raise ValueError('the ayah does not fit in the zone')
    oy=y0+(y1-y0-H)*kw_get('lean',.5)-up; out=[]
    for l,row in enumerate(rows):
        for r in row:
            g=r['g']; out.append(dict(i=r['i'],line=l,text=txt[r['i']],mask=g['mask'],x=int(round(r['right']-g['L'])),y=int(round(oy+ylist[l]-g['U'])),right=r['right'],q=g['q'],ink=(r['right']+r['ink'][0],r['right']+r['ink'][1]),box=(oy+ylist[l]+r['ys'][0],oy+ylist[l]+r['ys'][1])))
    return s,out
LEAN={'lean':.5}
kw_get=lambda k,d: LEAN.get(k,d)


# ---- the voice: when every letter is lit
def envelope(wav,rate=16000,hop=160):
    raw=subprocess.run(['ffmpeg','-v','error','-i',wav,'-ac','1','-ar',str(rate),'-f','s16le','-'],capture_output=True).stdout
    a=np.frombuffer(raw,'<i2').astype(np.float32)/32768; n=len(a)//hop; e=np.sqrt((a[:n*hop].reshape(n,hop)**2).mean(1)+1e-12)
    return cv2.GaussianBlur(e[None],(0,0),1.6)[0]
def letter_times(words,voice,env=None):
    """words as recited (clean), voice = [[start,end]] per word -> per word [(t0,t1) of every letter]. The end of a word's sound is the start of
    the next one's, unless the reciter pauses between them"""
    n=len(words); out=[]
    for i,w in enumerate(words):
        a,b=voice[i]; nxt=voice[i+1][0] if i+1<n else b
        pause=i+1<n and nxt-b>.28
        if i+1<n and not pause: b=max(b,min(nxt,b+.28)) if nxt>=b else nxt if nxt>a+.15 else b
        W=np.array(weights(w,stop=(i==n-1) or pause)); c=np.concatenate([[0],np.cumsum(W)/W.sum()]); t=a+(b-a)*c
        out.append([(float(t[j]),float(t[j+1])) for j in range(len(W))])
    return out
def voice_keys(p,lt,word):
    """[[time, fraction of the word's ink that is lit]]: the light crosses a letter while that letter is heard, and a kashida while its long
    vowel is: before a long vowel it belongs to the vowel, otherwise to the letter it stretches"""
    cl=clusters(word); r,l=p['ink'][1],p['ink'][0]; span=max(r-l,1); left={}; kash={}
    for (j,k,_,_),q in zip(pieces(p['text']),p['q']):
        if q is not None: (kash if k else left)[j]=p['right']-q[1]
    ks=[[lt[0][0],0.]]; f=0.
    for j,(t0,t1) in enumerate(lt):
        x=left.get(j)
        if j in kash and not (j+1<len(cl) and (is_madd(cl,j+1) or is_leen(cl,j+1))): x=kash[j]
        if x is None: continue
        f=max(f,min(1.,(r-x)/span)); ks.append([t1,f])
    ks[-1][1]=1.; out=[ks[0]]
    for k in ks[1:]:
        if k[0]-out[-1][0]<.02: out[-1][1]=k[1]
        else: out.append(k)
    return [[round(float(t),3),round(float(v),4)] for t,v in out]
