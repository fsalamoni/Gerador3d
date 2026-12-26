# Seis cenarios desfocados desenhados por codigo (sem foto, sem download), webp 1600x900.
# Uso: python scripts/fundos.py frontend/public/fundos   (precisa de numpy e pillow)
import numpy as np, sys
from PIL import Image, ImageDraw, ImageFilter
W,H=1600,900; O=sys.argv[1]
yy,xx=np.mgrid[0:H,0:W].astype(np.float32); u,v=xx/W,yy/H
def noise(seed,octs=6,base=3,ax=1.0):
    r=np.random.default_rng(seed); n=np.zeros((H,W),np.float32); a=1;t=0
    for o in range(octs):
        k=base*2**o; g=r.random((k+2,int((k+2)*1.8*ax)+2)).astype(np.float32)
        n+=a*np.asarray(Image.fromarray(g).resize((W,H),3)); t+=a; a*=.55
    return n/t
def grad(*st):
    p=[s[0] for s in st]; return np.stack([np.interp(v,p,[s[1][c] for s in st]) for c in range(3)],-1).astype(np.float32)
def blur(a,r): return np.asarray(Image.fromarray(np.clip(a,0,255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(r))).astype(np.float32)
def glow(a,x,y,r,c,k=1): d=np.hypot(xx-x,yy-y)/r; return a+(np.exp(-d*d)*k)[...,None]*np.array(c,np.float32)
def bokeh(a,pts):
    for x,y,r,c,k in pts:
        d=np.hypot(xx-x,yy-y); m=np.clip((r-d)/2.5,0,1)*(.65+.35*np.clip(d/r,0,1)**4)*k; a=a+m[...,None]*np.array(c,np.float32)
    return a
def layer(a,draw,r,tex=None):
    im=Image.new("RGBA",(W,H),(0,0,0,0)); draw(ImageDraw.Draw(im)); im=np.asarray(im).astype(np.float32); al=im[...,3:]/255
    pre=np.stack([blur(np.repeat(im[...,c:c+1]*al,3,2),r)[...,0] for c in range(3)],-1); A=blur(np.repeat(al*255,3,2),r)[...,:1]/255
    if tex is not None: pre=pre*tex[...,None]
    return a*(1-A)+pre
def done(a,name,vig=.55):
    a=a*(1-vig*np.clip(np.hypot((u-.5)*1.25,(v-.5)*1.1)*1.35-.25,0,1)**1.5)[...,None]
    a=a+np.random.default_rng(9).normal(0,1.6,(H,W,1)); f=f"{O}/{name}.webp"
    Image.fromarray(np.clip(a,0,255).astype(np.uint8)).save(f,quality=80,method=6)
R=np.random.default_rng
def taverna():
    a=grad((0,(38,20,10)),(.45,(92,50,24)),(1,(30,15,8)))*(.75+.5*noise(1,6,3,.3))[...,None]
    def beams(d):
        for x in range(-40,W,260): d.rectangle((x,0,x+46,H*.78),fill=(34,18,9,255))
        d.rectangle((0,70,W,130),fill=(28,14,7,255)); d.rectangle((0,330,W,352),fill=(44,24,12,255)); d.rectangle((0,520,W,540),fill=(44,24,12,255))
    a=layer(a,beams,7)
    def shelf(d):
        r=R(3)
        for y in(330,520):
            x=20
            while x<W:
                w=int(r.integers(22,46)); h=int(r.integers(60,130)); c=[(70,92,48),(120,58,22),(56,40,74),(130,96,40)][r.integers(4)]
                if r.random()<.72: d.rounded_rectangle((x,y-h,x+w,y),8,fill=c+(255,)); d.rectangle((x+w*.32,y-h-24,x+w*.68,y-h+4),fill=c+(255,))
                x+=w+int(r.integers(10,40))
    a=layer(a,shelf,8); a=layer(a,lambda d:d.rectangle((0,H*.8,W,H),fill=(48,26,13,255)),10)
    r=R(4)
    for x,y in((250,210),(820,150),(1370,230)): a=glow(a,x,y,330,(150,80,22),.9)
    return bokeh(a,[(r.integers(W),r.integers(90,620),r.integers(14,38),(150,88,28),r.uniform(.25,.8)) for _ in range(34)]+[(x,y,34,(255,190,90),1) for x,y in((250,210),(820,150),(1370,230))])
def floresta():
    a=grad((0,(150,185,120)),(.4,(96,142,84)),(.75,(40,72,40)),(1,(18,34,18)))*(.7+.6*noise(11,5,4))[...,None]; a=glow(a,1050,120,520,(120,120,60),.9)
    for dep,(n,wd,c,b) in enumerate(((16,26,(78,112,72),14),(10,52,(44,66,42),10),(6,96,(20,32,20),6))):
        def trunks(d,n=n,wd=wd,c=c,dep=dep):
            r=R(20+dep)
            for i in range(n):
                x=(i+r.uniform(.1,.9))*W/n; w=wd*r.uniform(.6,1.25); s=r.uniform(-50,50)
                d.polygon([(x-w*.35+s,0),(x+w*.35+s,0),(x+w*.6,H*(.72+.1*dep)),(x-w*.6,H*(.72+.1*dep))],fill=c+(255,))
        a=layer(a,trunks,b); a=a*(1-.35*np.clip((v-.7)*3,0,1)*(dep==2))[...,None]
    ray=np.clip(noise(31,3,3,3),0,1); ang=(xx-1150)/(yy+260); s=np.interp(ang,np.linspace(ang.min(),ang.max(),400),np.convolve(R(6).random(400),np.ones(9)/9,'same'))
    a=a+(np.clip(s-.45,0,1)*3*np.clip(1-v*1.1,0,1))[...,None]*np.array((95,100,52),np.float32)
    r=R(7); return bokeh(a,[(r.integers(W),r.integers(0,520),r.integers(12,44),(70,90,34),r.uniform(.15,.6)) for _ in range(60)])
def masmorra():
    a=np.zeros((H,W,3),np.float32)+(52,54,60)
    def bricks(d):
        r=R(2)
        for j,y in enumerate(range(0,H,82)):
            x=-(j%2)*90
            while x<W: w=int(r.integers(140,220)); g=int(r.integers(52,96)); d.rounded_rectangle((x+5,y+5,x+w-5,y+77),12,fill=(g,g,g+5,255)); x+=w
    a=layer(np.zeros((H,W,3),np.float32)+(20,20,23),bricks,5)*(.55+.9*noise(41,6,5))[...,None]
    def arch(d): d.pieslice((560,120,1040,640),180,360,fill=(8,8,11,255)); d.rectangle((560,378,1040,H),fill=(8,8,11,255))
    a=layer(a,arch,9); a=layer(a,lambda d:[d.rectangle((x,140,x+14,H),fill=(34,34,40,255)) for x in range(600,1030,62)],7)
    a=a*.62
    for x in(330,1270):
        d=np.hypot((xx-x),(yy-330)*.85)/430; a=a*(1+2.1*np.exp(-d*d)[...,None]*np.array((1.5,.85,.38),np.float32)); a=glow(a,x,330,120,(255,140,40),.75); a=glow(a,x,315,46,(255,220,130),1)
    return blur(a,3)
def montanhas():
    a=grad((0,(52,78,130)),(.35,(150,150,180)),(.55,(245,190,150)),(1,(240,200,170))); a=glow(a,1120,420,330,(90,60,20),1)
    a=a+(np.clip(noise(51,6,3,.5)-.5,0,1)*230*np.clip(1-v*1.7,0,1))[...,None]
    for i,(y,h,c) in enumerate(((470,230,(146,140,172)),(590,250,(96,98,138)),(720,260,(52,58,92)),(850,220,(22,28,50)))):
        r=R(60+i); n=1025; p=np.zeros(n); p[0]=r.random();p[-1]=r.random(); st=n-1;amp=1.
        while st>1:
            for k in range(st//2,n,st): p[k]=(p[k-st//2]+p[k+st//2])/2+r.uniform(-.5,.5)*amp
            st//=2; amp*=.52
        p=(p-p.min())/np.ptp(p); line=y-h*np.interp(np.arange(W),np.linspace(0,W,n),p); m=np.clip((yy-line)/3,0,1)[...,None]
        sn=np.clip(1-(yy-line)/(h*.33)+(noise(70+i,5,8)-.5)*2.2,0,1)[...,None]*m*(.75-.2*i if i<3 else 0)
        a=a*(1-m)+np.array(c,np.float32)*m; a=a*(1-sn)+np.array((222,214,226),np.float32)*sn; a=a+(np.clip((yy-y+40)/200,0,1)*m[...,0]*30)[...,None]
    return blur(a,4)
def espaco():
    n1,n2,n3=noise(81,7,2),noise(82,7,3),noise(83,6,4); a=np.zeros((H,W,3),np.float32)+(6,7,18); k=lambda n,t,g:np.clip((n-t)*g,0,1)[...,None]
    a=a+k(n1,.42,3)*np.array((92,34,130))+k(n2,.48,3.2)*np.array((20,92,150))+k(n1*n2*2,.52,3)*np.array((190,80,110)); a=a*(1-.75*k(n3,.55,4)); a=blur(a,3); r=R(8)
    for _ in range(900): x,y=int(r.integers(W)),int(r.integers(H)); a[y,x]+=r.uniform(60,255)
    for _ in range(46): a=glow(a,r.integers(W),r.integers(H),r.uniform(2.2,5),(230,235,255),r.uniform(.5,1))
    d=np.hypot(xx-1290,yy-250); m=np.clip(170-d,0,1)[...,None]; lit=np.clip(((1290-xx)*.7+(250-yy)*.5)/170+.35,0.03,1)[...,None]
    a=a*(1-m)+m*lit*(np.array((214,150,104),np.float32)*(.7+.6*noise(84,5,10,.12))[...,None]); return glow(a,1200,190,210,(60,40,28),.5)
def biblioteca():
    a=np.zeros((H,W,3),np.float32)+(24,14,9)
    def books(d):
        r=R(5)
        for bx in range(0,W,400):
            for y in range(20,H,172):
                x=bx+34
                while x<bx+372:
                    w=int(r.integers(14,34)); h=int(r.integers(96,142)); c=[(122,40,32),(44,70,52),(40,52,92),(134,96,48),(84,56,36),(150,126,86)][r.integers(6)]
                    if r.random()<.93: d.rectangle((x,y+148-h,x+w-2,y+148),fill=c+(255,)); d.rectangle((x,y+160-h,x+w-2,y+166-h),fill=(196,156,80,255))
                    x+=w
                d.rectangle((bx,y+148,bx+400,y+166),fill=(74,42,22,255))
            d.rectangle((bx-22,0,bx+26,H),fill=(62,35,18,255))
    a=layer(a,books,6)*(.7+.4*noise(91,4,3))[...,None]; a=a*.36
    for x,y in((400,190),(1200,190)):
        d=np.hypot(xx-x,yy-y)/470; a=a*(1+1.7*np.exp(-d*d)[...,None]*np.array((1.3,.95,.6),np.float32)); a=glow(a,x,y,80,(255,190,100),.9)
    r=R(12); return bokeh(a,[(r.integers(W),r.integers(H),r.integers(8,22),(120,84,40),r.uniform(.12,.4)) for _ in range(30)])
for f in (taverna,floresta,masmorra,montanhas,espaco,biblioteca): done(f(),f.__name__)
