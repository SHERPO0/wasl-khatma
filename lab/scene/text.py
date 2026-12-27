# draws every word of the ayah as its own coverage mask (white on black, full frame), from a layout in scene.json
import json, subprocess, sys, os
C=json.load(open(os.environ.get('SCENE','scene.json')))
CH=os.environ['CHROME_PATH']   # a headless Chrome
ROOT=os.path.abspath(os.path.join(os.path.dirname(__file__),'..','..'))
FONT=f'{ROOT}/public/fonts/AMoshref-NaskhV2-Regular.otf'; LABEL=f'{ROOT}/public/fonts/TSHikayat-Light.ttf'
def html(items,bg='#000'):
    h=f'<meta charset=utf8><style>@font-face{{font-family:N;src:url(file://{FONT})}}@font-face{{font-family:H;src:url(file://{LABEL});font-weight:300 900}}html,body{{margin:0;background:{bg};width:1080px;height:1920px;overflow:hidden}}p{{position:absolute;margin:0;white-space:pre;direction:rtl;line-height:1;color:#fff}}</style>'
    for w in items: h+=f'<p style="{w["css"]}">{w["t"]}</p>'
    return h
def shot(items,out):
    items=[dict(i,t=i['t'].replace('{ROOT}',ROOT)) for i in items]
    f=f'/tmp/t_{os.getpid()}.html'; open(f,'w').write(html(items))
    subprocess.run([CH,'--no-sandbox','--allow-file-access-from-files','--hide-scrollbars','--window-size=1080,1920','--virtual-time-budget=3000',f'--screenshot={out}',f'file://{f}'],check=True,capture_output=True)
T='\u0640'
def word(w): return dict(t=w['w'].replace('_',T*w.get('k',0)),css=f"font-family:N;font-size:{w['size']}px;right:{1080-w['x']}px;top:{w['y']}px")
if __name__=='__main__':
    os.makedirs('text',exist_ok=True)
    for i,w in enumerate(C['words']): shot([word(w)],f'text/w{i}.png')
    for i,l in enumerate(C.get('labels',[])): shot([dict(t=l['t'],css=l['css'])],f'text/l{i}.png')
