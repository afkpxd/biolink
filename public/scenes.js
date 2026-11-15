// The page's moving backgrounds. Each one is a WebGL fragment shader that defines `vec3 scene(vec2 uv)`,
// built on the shared helpers in `head` and finished by `tail` (highlights, edge darkening, dither, see-through over a picture).
//
// What a scene can use:
//   uv        the pixel, centred, with the screen 1 unit tall (x runs wider on a landscape screen)
//   t         seconds (already scaled by the Speed slider)      m   the pointer, 0..1 (0.5 = middle)
//   a         how hard the music is hitting right now, 0..1     r   the canvas size in pixels
//   c1 c2 c3  the page's three colours                           K   the scene's own sliders, K.x … K.w
// Each entry: { label, opts: [[key, slider label, min, max, default], … up to four], src }.
(function (root) {
  const head = `precision highp float;
uniform vec2 r;uniform float t;uniform vec2 m;uniform float a;uniform vec3 c1,c2,c3;uniform float zm,br,vg,im;uniform vec4 K;
const float TAU=6.2831853;
const mat2 M2=mat2(1.6,1.2,-1.2,1.6);
mat2 rot(float x){float c=cos(x),s=sin(x);return mat2(c,-s,s,c);}
float hash(vec2 p){vec3 q=fract(vec3(p.xyx)*.1031);q+=dot(q,q.yzx+33.33);return fract((q.x+q.y)*q.z);}
vec2 hash2(vec2 p){vec3 q=fract(vec3(p.xyx)*vec3(.1031,.1030,.0973));q+=dot(q,q.yzx+33.33);return fract((q.xx+q.yz)*q.zy);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.);
float na=dot(hash2(i)-.5,f),nb=dot(hash2(i+vec2(1.,0.))-.5,f-vec2(1.,0.)),nc=dot(hash2(i+vec2(0.,1.))-.5,f-vec2(0.,1.)),nd=dot(hash2(i+vec2(1.,1.))-.5,f-vec2(1.,1.));
return clamp(.5+2.1*mix(mix(na,nb,u.x),mix(nc,nd,u.x),u.y),0.,1.);}
float fbm(vec2 p){float v=0.,s=.5;for(int i=0;i<5;i++){v+=s*noise(p);p=M2*p+vec2(1.7,9.2);s*=.5;}return v*1.0323;}
float fbm3(vec2 p){float v=0.,s=.5;for(int i=0;i<3;i++){v+=s*noise(p);p=M2*p+vec2(1.7,9.2);s*=.5;}return v*1.1429;}
vec3 voro(vec2 p,float tt){vec2 g=floor(p),f=fract(p);float d1=8.,d2=8.,id=0.;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(float(i),float(j));vec2 h=hash2(g+o);
float d=length(o+.5+.4*sin(tt+TAU*h)-f);if(d<d1){d2=d1;d1=d;id=h.x;}else if(d<d2)d2=d;}
return vec3(d1,d2,id);}
vec3 voroE(vec2 p,float tt){vec2 g=floor(p),f=fract(p),mg=vec2(0.),mr=vec2(0.);float md=8.,id=0.;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(float(i),float(j));vec2 h=hash2(g+o);
vec2 rr=o+.5+.4*sin(tt+TAU*h)-f;float d=dot(rr,rr);if(d<md){md=d;mr=rr;mg=o;id=h.x;}}
float ed=8.;
for(int j=-2;j<=2;j++)for(int i=-2;i<=2;i++){vec2 o=mg+vec2(float(i),float(j));vec2 h=hash2(g+o);
vec2 rr=o+.5+.4*sin(tt+TAU*h)-f;vec2 df=rr-mr;if(dot(df,df)>1e-5)ed=min(ed,dot(.5*(mr+rr),normalize(df)));}
return vec3(ed,sqrt(md),id);}
float stars(vec2 p,float dens){vec2 g=floor(p),f=fract(p)-.5;vec2 h=hash2(g);
float d=length(f-(hash2(g+11.7)-.5)*.76);
return step(1.-dens,h.x)*smoothstep(.09,0.,d)*(.3+.7*h.y*h.y)*(.6+.4*sin(t*(1.+h.y*3.)+h.x*40.));}
`;
  const tail = `
void main(){vec2 uv=(gl_FragCoord.xy-.5*r)/r.y;vec3 col=max(scene(uv/zm),0.)*br;
vec3 hi=min(max(col-.75,0.)/.25,8.);col=min(col,.75)+.25*(1.-2./(exp(2.*hi)+1.));
col*=max(0.,1.-vg*dot(uv,uv));
col+=(hash(gl_FragCoord.xy+fract(t)*61.)-.5)/255.;
float al=im>0.?clamp(max(col.r,max(col.g,col.b))*im,0.,1.):1.;gl_FragColor=vec4(min(col,vec3(al)),al);}`;

  // The first-generation toolkit, kept for the scenes that stay as they were (they set legacy: true).
  const legacy = { head: `precision highp float;
uniform vec2 r;uniform float t;uniform vec2 m;uniform float a;uniform vec3 c1,c2,c3;uniform float zm,br,vg,im;uniform vec4 K;
float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,s=.5;for(int i=0;i<5;i++){v+=s*noise(p);p=p*2.02+vec2(1.7,9.2);s*=.5;}return v;}
`, tail: `
void main(){vec2 uv=(gl_FragCoord.xy-.5*r)/r.y;vec3 col=max(scene(uv/zm),0.)*br;
col=col*1.15/(1.+.25*col);col*=max(0.,1.-vg*dot(uv,uv));
col+=(hash(gl_FragCoord.xy+fract(t))-.5)/255.;
// With an image behind, dark areas turn see-through and the light stays on top.
float al=im>0.?clamp(max(col.r,max(col.g,col.b))*im,0.,1.):1.;gl_FragColor=vec4(min(col,vec3(al)),al);}` };

  const scenes = {
    veins: { legacy: true, label: "Veins", opts: [["glow","Vein glow",0,3,1],["thick","Vein thickness",0.3,3,1],["haze","Background haze",0,3,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.7+(m-.5)*.4;float tt=t*.07;
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
vec2 w=vec2(fbm(p+3.*q+vec2(1.7,9.2)+tt*1.3),fbm(p+3.*q+vec2(8.3,2.8)-tt));
float f=fbm(p+3.5*w);
vec3 col=vec3(.006)+(c1*smoothstep(.4,1.05,f)*.28+vec3(.05)*smoothstep(.3,.9,length(w))*.6)*K.z;
float v=1.-abs(2.*fbm(p*1.25+2.6*w+vec2(0.,tt*2.))-1.);
col+=(mix(c1,c2,pow(v,30./K.y))*pow(v,14./K.y)*(.55+2.2*a)+c3*pow(v,60./K.y)*(.25+1.4*a))*K.x;
return col+c1*a*.1;}` },
    // Layered gas clouds in two colours with dark dust lanes and a field of twinkling stars.
    nebula: { label: "Nebula", opts: [["dense", "Cloud density", 0.2, 2.5, 1], ["stars", "Stars", 0, 4, 1], ["swirl", "Swirl", 0, 2, 1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.2+(m-.5)*.3;float tt=t*.03;
vec2 q=vec2(fbm3(p*.9+tt),fbm3(p*.9+vec2(5.2,1.3)-tt))-.5;
vec2 w=p+1.1*K.z*q;
float big=fbm3(w*.55+7.);
float f=fbm(w*1.3+vec2(tt,0.));
float wisp=1.-abs(2.*fbm3(w*2.1-vec2(0.,tt)+f)-1.);
float dens=smoothstep(.38,.72,big+(K.x-1.)*.16)*(.35+.65*smoothstep(.3,.7,f));
vec3 gas=mix(c1,c2,smoothstep(.35,.65,noise(w*.8+vec2(3.7,1.9)-tt)+.3*(f-.5)));
vec3 col=vec3(.004,.004,.012);
col+=gas*dens*(.5+.7*pow(wisp,3.));
col+=c3*pow(dens,2.5)*pow(wisp,6.)*.9;
col+=mix(c2,c1,.5)*.05*smoothstep(.3,.6,big);
col*=1.-.55*smoothstep(.5,.68,fbm3(w*2.6+11.))*dens;
col*=.85+.7*a;
float st=stars(uv*40.+3.,.14)+stars(uv*21.+11.,.08)*1.6;
col+=mix(vec3(1.),c3,.3)*st*K.y*(1.-.8*dens);
return col;}` },
    smoke: { legacy: true, label: "Smoke", opts: [["thick","Thickness",0.5,1.8,1],["strands","Glowing strands",0,3,1],["rise","Rise speed",0,4,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.3+(m-.5)*.3;float tt=t*.06;
vec2 q=vec2(fbm(p*1.2+vec2(0.,-tt*2.*K.z)),fbm(p*1.2+vec2(4.1,2.7)+tt));
vec2 w=vec2(fbm(p+2.5*q+vec2(1.7,9.2)-vec2(0.,tt*3.*K.z)),fbm(p+2.5*q+vec2(8.3,2.8)+tt));
float d=fbm(p*1.5+3.*w-vec2(0.,tt*4.*K.z));
float wisp=smoothstep(.32,.95,d*K.x);
float thin=pow(1.-abs(2.*fbm(p*2.+2.*w+vec2(tt,-tt*5.*K.z))-1.),7.);
vec3 col=vec3(.006)+vec3(.2,.2,.22)*wisp*wisp*(.4+d);
col+=c1*wisp*(.16+.9*length(q-.5));
col+=mix(c1,c2,d)*thin*(.15+wisp)*(.55+1.4*a)*K.y+c3*pow(wisp,5.)*.3;
return col;}` },
    magma: { legacy: true, label: "Magma", opts: [["width","Crack width",0.3,3,1],["plates","Plate size",0.5,2.5,1],["heat","Heat",0,2.5,1]], src: `vec3 voro(vec2 p,float tt){vec2 g=floor(p),f=fract(p);float d1=8.,d2=8.,id=0.;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(float(i),float(j));
vec2 h=vec2(hash(g+o),hash(g+o+17.3));vec2 c=.5+.4*sin(tt+6.2832*h);
float d=length(o+c-f);if(d<d1){d2=d1;d1=d;id=h.x;}else if(d<d2)d2=d;}
return vec3(d1,d2,id);}
vec3 scene(vec2 uv){
vec2 p=uv*2.4/K.y+(m-.5)*.3;float tt=t*.04;
vec2 w=vec2(fbm(p+vec2(tt,0.)),fbm(p+vec2(5.2,1.3)-tt));
vec2 pp=p+1.5*w;vec3 v=voro(pp,tt*5.);
float crack=v.y-v.x;float heat=fbm(pp*.8-tt*3.)*K.z;
float glow=smoothstep((.2+.14*heat)*K.x,0.,crack);
float core=smoothstep(.05*K.x,0.,crack);
vec3 crust=vec3(.022,.018,.018)*(.5+1.2*fbm(pp*5.))*smoothstep(0.,.3,crack);
vec3 col=crust+c1*glow*glow*(.3+1.1*heat+a)+c2*core*(.5+1.2*heat)+c3*core*core*heat*.9;
return col+c1*.07*smoothstep(.35,.95,heat);}` },
    // Rolling storm cloud lit from inside; forked lightning strikes, flickers and lights the cloud around it.
    storm: { label: "Storm", opts: [["rate", "Strike rate", 0.2, 3, 1], ["clouds", "Cloud glow", 0, 2.5, 1], ["bolts", "Bolt brightness", 0, 3, 1]], src: `float bx(vec2 p,float sd){return p.x+(fbm3(vec2(p.y*1.2+sd*7.,sd))-.5)*.7+(noise(vec2(p.y*7.+sd*3.,sd*2.))-.5)*.08+(noise(vec2(p.y*26.,sd*5.))-.5)*.02;}
vec3 scene(vec2 uv){
vec2 p=uv+(m-.5)*.15;float tt=t*.04;
vec2 q=vec2(fbm3(p*1.1+tt),fbm3(p*1.1+vec2(5.2,1.3)-tt))-.5;
vec2 w=p+.9*q;
float big=fbm3(w*.9+vec2(tt*2.,3.));
float cl=fbm(w*1.9+vec2(tt*3.,0.));
float body=smoothstep(.3,.68,big)*(.4+.6*smoothstep(.28,.72,cl));
vec3 col=vec3(.004,.004,.007)+mix(vec3(.03,.034,.05),vec3(.1,.11,.15),cl)*body*K.y;
col+=c1*body*(.05+.2*smoothstep(.5,.8,cl))*(.6+a)*K.y;
for(int i=0;i<3;i++){float fi=float(i);
float ph=t*(.28+fi*.09)*K.x+fi*3.7;float k=floor(ph),fr=fract(ph);
float sd=hash(vec2(k,fi*9.1));
float on=step(.42,sd)*(exp(-fr*5.)+.7*exp(-abs(fr-.13)*45.))+a*.4*step(.5,sd);
if(on>.01){
vec2 bp=vec2(p.x-(sd-.5)*1.5,p.y);
float x=abs(bx(bp,sd*10.+fi));
float by=.3-sd*.45,sl=(sd>.7?.5:-.45),dn=max(by-bp.y,0.);
float xf=abs(bx(vec2(bp.x-sl*dn,bp.y),sd*10.+fi));
float b=.003/(x+.003)+.012/(x+.05);
float f=(.0016/(xf+.0016)+.004/(xf+.05))*smoothstep(0.,.1,dn)*exp(-dn*2.5);
col+=mix(c1,c3,.75)*(b+f*.6)*K.z*on;
col+=mix(c1,c2,.3)*on*(.5*body+.06)*exp(-x*2.5)*K.y;}}
return col;}` },
    // Satin: a folded sheet with real shading, so the ribbons catch the light as they move.
    silk: { label: "Silk", opts: [["ribbons", "Ribbon count", 0.3, 3, 1], ["sheen", "Sheen", 0, 3, 1], ["wave", "Waviness", 0, 2.5, 1]], src: `float silkH(vec2 p,vec2 w,float tt){float f=p.y*1.15+1.1*K.z*(w.x-.5)+.35*sin(p.x*1.1+tt*2.+w.y*3.);
return .6*sin(f*4.4*K.x+w.y*3.)+.3*sin(f*10.3*K.x-tt*3.+w.x*4.)+.1*sin(f*23.*K.x+tt*2.);}
vec3 scene(vec2 uv){
vec2 p=uv*1.3+(m-.5)*.3;float tt=t*.07;
vec2 w=vec2(noise(p*.6+tt)+.4*noise(p*1.5-tt),noise(p*.6+vec2(3.1,7.7)-tt));
float h=silkH(p,w,tt),hx=silkH(p+vec2(.01,0.),w,tt),hy=silkH(p+vec2(0.,.01),w,tt);
vec3 n=normalize(vec3((h-hx)*10.,(h-hy)*10.,1.));
vec3 l=normalize(vec3(.35,.55,.75));
float diff=max(dot(n,l),0.);
float spec=pow(max(dot(n,normalize(l+vec3(0.,0.,1.))),0.),48.);
float fold=.5+.5*h;
vec3 col=vec3(.004)+mix(c2,c1,fold)*(.03+.5*pow(diff,3.))*(.4+.6*fold);
col+=mix(c1,c3,.6)*spec*(.55+1.1*a)*K.y+c3*pow(spec,5.)*.5*K.y;
return col;}` },
    ink: { legacy: true, label: "Ink", opts: [["lines","Line count",0.3,3,1],["weight","Line weight",0.3,3,1],["fill","Colour fill",0,4,1]], src: `vec3 scene(vec2 uv){
vec2 p=uv*1.6+(m-.5)*.3;float tt=t*.05;
for(int i=1;i<4;i++){float fi=float(i);
p+=.35/fi*vec2(sin(p.y*1.7*fi+tt*3.+fi),cos(p.x*1.5*fi-tt*2.+fi*2.));}
vec2 q=vec2(fbm(p+tt),fbm(p+vec2(5.2,1.3)-tt));
float d=fbm(p*1.2+2.2*q);
float iso=abs(fract(d*7.*K.x-tt)-.5);
float line=pow(smoothstep(.1*K.y,0.,iso),2.);
float hot=smoothstep(.4,.8,d);
vec3 col=vec3(.006)+c1*hot*hot*.26*K.z+c2*(1.-hot)*d*.05;
col+=mix(c1,c2,q.x)*line*(.32+1.1*hot+a)+c3*line*pow(hot,2.)*.8;
return col;}` },
    web: { legacy: true, label: "Neurons", opts: [["cells","Cell size",0.5,2.5,1],["lines","Line glow",0,3,1],["nodes","Node glow",0,3,1]], src: `vec3 voro(vec2 p,float tt){vec2 g=floor(p),f=fract(p);float d1=8.,d2=8.,id=0.;
for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){vec2 o=vec2(float(i),float(j));
vec2 h=vec2(hash(g+o),hash(g+o+17.3));vec2 c=.5+.4*sin(tt+6.2832*h);
float d=length(o+c-f);if(d<d1){d2=d1;d1=d;id=h.x;}else if(d<d2)d2=d;}
return vec3(d1,d2,id);}
vec3 scene(vec2 uv){
vec2 p=uv*3.2/K.x+(m-.5)*.4;float tt=t*.05;
p+=.6*vec2(fbm(p*.6+tt),fbm(p*.6+vec2(5.2,1.3)-tt));
vec3 v=voro(p,tt*8.);float e=v.y-v.x;
float line=smoothstep(.09,0.,e),fine=smoothstep(.018,0.,e);
float pulse=pow(.5+.5*sin(t*(.5+v.z)+v.z*40.),8.);
float flow=pow(.5+.5*sin(v.x*18.-t*2.+v.z*20.),6.);
vec3 col=vec3(.006)+(c1*line*(.1+.35*a)+mix(c1,c3,.55)*fine*(.35+.5*flow+a))*K.y;
col+=mix(c1,c2,v.z)*smoothstep(.3,0.,v.x)*(.04+.5*pulse)*K.z;
return col+c3*smoothstep(.06,0.,v.x)*(.25+pulse)*K.z;}` },
    caustics: { legacy: true, label: "Deep water", opts: [["size","Ripple size",0.5,2.5,1],["sharp","Sharpness",0.4,2,1],["tint","Water tint",0,5,1]], src: `vec3 scene(vec2 uv){
vec2 p=mod(uv*3.6/K.x+(m-.5)*.6,6.2832)-250.;vec2 i=p;float c=1.,tt=t*.3;
for(int n=0;n<5;n++){float tn=tt*(1.-3.5/float(n+1));
i=p+vec2(cos(tn-i.x)+sin(tn+i.y),sin(tn-i.y)+cos(tn+i.x));
c+=1./length(vec2(p.x/(sin(i.x+tn)/.005),p.y/(cos(i.y+tn)/.005)));}
c=1.17-pow(c/5.,1.4);float k=pow(abs(c),8.*K.y);
float depth=.6+.4*fbm(uv*1.5+t*.03);
vec3 col=vec3(.006)+c1*(.05*K.z+k*(.45+a))*depth+c2*k*k*.25+c3*pow(k,3.)*.45;
return col;}` },
    // A spiral galaxy seen at a tilt: arms, dust lanes, bright knots of new stars, a glowing core.
    galaxy: { label: "Galaxy", opts: [["twist", "Arm twist", 0, 3, 1], ["core", "Core glow", 0, 3, 1], ["stars", "Stars", 0, 4, 1], ["size", "Size", 0.5, 2.5, 1]], src: `vec3 scene(vec2 uv){
vec2 u=rot(.45)*(uv-(m-.5)*.2)/K.w;u.y*=1.6;
float rad=length(u),ang=atan(u.y,u.x),tt=t*.02;
float sw=ang-log(rad+.04)*2.4*K.x+tt*5.;
vec2 sp=vec2(cos(sw),sin(sw))*(rad*2.6+.2);
float n=fbm(sp*2.1+(fbm3(sp*3.+tt)-.5)*1.4);
float arms=pow(.5+.5*cos(sw*2.),1.5);
float disc=exp(-rad*3.4);
float dens=(.25+.75*arms)*smoothstep(.3,.7,n+.25*arms)*disc;
float lanes=smoothstep(.5,.66,fbm3(sp*4.6-tt+n))*arms*smoothstep(.02,.15,rad);
float knots=pow(smoothstep(.62,.85,noise(sp*8.+3.)),2.)*arms*exp(-rad*4.5)*smoothstep(.05,.2,rad);
vec3 col=vec3(.004,.004,.011);
col+=mix(c1,c2,smoothstep(.08,.45,rad))*dens*2.4*(.75+.6*a);
col*=1.-.7*lanes;
col+=c2*knots*3.+c3*knots*knots*2.;
col+=(c3*exp(-rad*rad*110.)*(1.+.7*a)+mix(c3,c1,.5)*exp(-rad*7.5)*.55)*K.y;
col+=c1*.04*exp(-rad*1.5);
float st=stars(uv*44.,.13)+stars(uv*22.+5.,.07)*1.6;
return col+mix(vec3(1.),c3,.3)*st*K.z*.8;}` },
    // A total eclipse: streamers of corona, a thin bright ring, and a bead of sunlight on the edge.
    eclipse: { label: "Eclipse", opts: [["disc", "Disc size", 0.3, 2.2, 1], ["corona", "Corona length", 0.3, 3, 1], ["ring", "Ring brightness", 0, 3, 1]], src: `vec3 scene(vec2 uv){
vec2 u=uv-(m-.5)*.15;float rad=length(u),tt=t*.04;
float R=.2*K.x*(1.+.03*a);vec2 pc=u/max(rad,1e-4);
float o=max(rad-R,0.);
float rays=smoothstep(.25,.75,fbm(pc*2.4+vec2(tt,-tt)+(fbm3(pc*5.-tt)-.5)));
float fine=fbm3(pc*10.+o*2.5-tt*2.);
float corona=exp(-o*(7.-5.2*rays)/K.y)*(.2+1.1*rays)*(.45+.75*fine);
float inner=exp(-o*30./K.y);
float ring=.004/(abs(rad-R)+.003);
float ba=.9+.25*sin(tt*.7);vec2 bd=u-R*vec2(cos(ba),sin(ba));
float bead=.0005/(dot(bd,bd)+.0005);
vec3 col=c1*corona*(.6+.9*a)+c2*corona*corona*.5+mix(c3,c1,.35)*inner*.7*K.z+c3*ring*(.3+.7*rays)*K.z;
col*=smoothstep(R-.003,R+.003,rad);
col+=c3*bead*(.9+a)*K.z+mix(c3,c1,.5)*pow(bead,.35)*.25*K.z;
col+=c1*.014*(1.-smoothstep(R*.3,R,rad))*(.4+.6*fbm3(u*12.));
col+=vec3(.004)+c1*.03*exp(-rad*2.);
col+=vec3(stars(uv*44.,.11))*.6*smoothstep(R+.12,R+.5,rad);
return col;}` },
    // A rainy night: five depths of rain, mist near the ground and far lights out of focus.
    rain: { label: "Rain", opts: [["amount", "Rain amount", 0.2, 2.5, 1], ["wind", "Wind slant", -1.5, 1.5, 0], ["mist", "Mist", 0, 3, 1], ["len", "Streak length", 0.4, 2.5, 1]], src: `vec3 scene(vec2 uv){
vec2 q=uv+(m-.5)*.12;
float mist=fbm(q*1.3+vec2(t*.03,-t*.01));
vec3 col=vec3(.004,.005,.01)+c1*.11*smoothstep(.35,.7,mist)*K.z*(.35+smoothstep(.4,-.6,q.y));
col+=mix(c1,c2,.4)*.06*K.z*smoothstep(.1,-.55,q.y);
for(int i=0;i<2;i++){float fi=float(i);
vec2 bp=q*(3.2+fi*2.1)+vec2(fi*4.7,.3);vec2 g=floor(bp),f=fract(bp)-.5;vec2 h=hash2(g+fi*17.3);
float rr=.13+.13*h.x;float d=length(f-(h-.5)*.5);
float disc=smoothstep(rr,rr*.82,d)*(.55+.45*smoothstep(rr*.4,rr,d));
col+=mix(c1,c2,h.y)*disc*step(.5,h.x)*(.06+.03*sin(t*.6+h.y*40.))*K.z*smoothstep(.25,-.35,q.y);}
float sl=K.y*.35+.04;
for(int i=0;i<5;i++){float fi=float(i);
vec2 p=vec2(q.x+q.y*sl,q.y);
float x=p.x*(14.+fi*17.),id=floor(x),fx=fract(x);
float h=hash(vec2(id,fi*3.7));
float yy=p.y*(.45+fi*.16)+t*(1.1+h*.9)*(1.5-fi*.2)*.5+h*9.;
float cell=floor(yy),y=fract(yy);
float h2=hash(vec2(id*1.3+cell*7.1,fi+h*5.));
float wd=.035+.018*fi;
float line=smoothstep(wd,0.,abs(fx-.5-(h2-.5)*.5));
float trail=exp(-y*5./K.w)*smoothstep(0.,.02,y);
col+=mix(c1,c3,.6)*line*trail*step(1.-.34*K.x,h2)*(1.5-.25*fi)*(1.+a*.8);}
return col;}` },
    // Three decks of cloud drifting past a low sun, each lit on the side that faces it.
    clouds: { label: "Clouds", opts: [["cover", "Cloud cover", 0.3, 1.8, 1], ["wind", "Wind speed", 0, 4, 1], ["sun", "Sun glow", 0, 3, 1], ["size", "Cloud size", 0.5, 2.5, 1]], src: `vec3 scene(vec2 uv){
vec2 par=(m-.5)*.18;
vec2 sp=vec2(.35,-.26)+par*.5;float sd=length(uv-sp);
vec3 col=mix(vec3(.004,.005,.016),mix(c1,c2,.5)*.34,smoothstep(.55,-.45,uv.y));
col+=c2*exp(-sd*3.)*.55*K.z*(1.+a*.4)+c3*exp(-sd*sd*55.)*.7*K.z;
col+=vec3(stars(uv*42.,.1))*.5*smoothstep(-.05,.45,uv.y);
vec2 ld=normalize(sp-uv+1e-3);
for(int i=0;i<3;i++){float fi=float(i);
vec2 p=(uv+par*(1.+fi))*((.8+fi*.65)/K.w)+vec2(t*.016*K.y*(1.+fi*.7),fi*5.3);
float wr=noise(p*.6+7.)-.5;
float d=fbm(p+.35*wr),d2=fbm(p+ld*.12+.35*wr);
float thr=.47-.16*(K.x-1.)+fi*.012;
float dens=smoothstep(thr,thr+.24,d);
float lit=clamp(.5+(d-d2)*6.,0.,1.);lit=lit*lit*(3.-2.*lit);
vec3 cc=mix(c1*.07+vec3(.008),mix(c2,c3,.6)*.9,lit);
cc+=c3*exp(-sd*2.2)*.3*K.z*lit;
float rim=smoothstep(0.,.25,dens)*(1.-smoothstep(.25,.7,dens));
col=mix(col,cc+c3*rim*lit*.35*K.z,dens*(.9-fi*.1));}
return col;}` },
    // Five soft pools of colour that wander and melt into each other.
    mesh: { label: "Soft gradient", opts: [["flow", "Movement", 0, 3, 1], ["soft", "Softness", 0.4, 2, 1], ["light", "Top light", 0, 2, 1]], src: `vec3 scene(vec2 uv){
float tt=t*.1*K.x;vec2 p=uv+(m-.5)*.2;
p+=.22*(vec2(fbm3(p*.8+tt*.5),fbm3(p*.8+vec2(5.2,1.3)-tt*.5))-.5);
float k=2.4/(K.y*K.y),ws=0.;vec3 acc=vec3(0.);
for(int i=0;i<5;i++){float fi=float(i);
vec2 d=p-vec2(sin(tt*(.7+.13*fi)+fi*2.1)*.6,cos(tt*(.6+.17*fi)+fi*1.3)*.34);
float w=exp(-dot(d,d)*k);w*=w;
vec3 cc=fi<.5?c1:fi<1.5?c2:fi<2.5?mix(c1,c3,.55):fi<3.5?mix(c2,c1,.35):c3;
acc+=cc*w;ws+=w;}
vec3 col=acc/(ws+1e-4);
col+=vec3(.1)*K.z*smoothstep(-.2,.6,uv.y);
return col;}` },
    // Two colours blended in true light (no muddy middle), with a slow sway and a soft spot that follows the pointer.
    gradient: { label: "Gradient", opts: [["angle", "Angle", 0, 6.28, 1.2], ["mix", "Colour mix", 0.3, 1.8, 1], ["light", "Light spot", 0, 2, 1]], src: `vec3 scene(vec2 uv){
vec2 d=vec2(cos(K.x),sin(K.x));
float g=dot(uv,d)*K.y*.9+.5+.06*sin(dot(uv,vec2(-d.y,d.x))*3.+t*.12)+.05*(fbm3(uv*1.2+t*.02)-.5);
g=smoothstep(0.,1.,clamp(g,0.,1.));
vec3 col=sqrt(mix(c1*c1,c2*c2,g));
float s=length(uv-(m-.5)*vec2(r.x/r.y,1.)*.8);
col=mix(col,c3,exp(-s*s*3.)*.32*K.z);
return col;}` },
    // Glassy bubbles rising through sunlit water, each with its rim, highlight and glow from below.
    bubbles: { label: "Bubbles", opts: [["rise", "Rise speed", 0, 3, 1], ["size", "Bubble size", 0.5, 2, 1], ["rays", "Light rays", 0, 2, 1]], src: `vec3 scene(vec2 uv){
vec3 col=mix(c2*.42,c1*.95,smoothstep(-.6,.6,uv.y));
col=mix(col,c3,.1*smoothstep(.1,.6,uv.y));
float ray=pow(noise(vec2((uv.x+uv.y*.5)*4.5,t*.06)),2.)*smoothstep(-.5,.5,uv.y);
float ray2=pow(noise(vec2((uv.x+uv.y*.5)*9.+4.,t*.09)),3.)*smoothstep(-.4,.5,uv.y);
col+=c3*(ray*.22+ray2*.12)*K.z;
for(int L=0;L<4;L++){float fl=float(L);float sc=(1.7+fl*1.25)/K.y;
float gx=uv.x*sc+fl*3.7,id=floor(gx);
vec2 h=hash2(vec2(id,fl*7.1));
float cyc=t*(.04+.06*h.y)*K.x*(1.2-fl*.18)+h.x*7.;
vec2 h3=hash2(vec2(id+floor(cyc/1.7)*13.7,fl+2.3));
float cy=mod(cyc,1.7)-.85;
float rn=min((.16+.2*h.y)*(.6+.8*h3.y),.44);
float ox=rn+.03+(1.-2.*rn-.06)*h3.x+sin(t*.7+h3.y*6.+cy*5.)*.03;
vec2 q=vec2(fract(gx)-ox,(uv.y-cy)*sc)/rn;float d=length(q);
if(d<1.&&h3.x>.2){
float edge=smoothstep(1.,.95,d);
float rim=pow(d,5.);
float top=smoothstep(.36,0.,length(q-vec2(-.36,.42)));
float glint=smoothstep(.1,.03,length(q-vec2(-.42,.5)));
float under=smoothstep(.55,0.,length(q-vec2(.28,-.46)));
float lit=1.-fl*.17;
col=mix(col,col*1.08+c3*.04,edge*.6);
col+=(c3*rim*.6+mix(c3,c1,.3)*top*.45+vec3(1.)*glint*.85+mix(c2,c3,.4)*under*.2)*edge*lit;}}
return col;}` },
    // Glints of light: four-point stars with a finer diagonal flare, breathing in and out over a soft haze.
    sparkle: { label: "Sparkle", opts: [["stars", "Star amount", 0.3, 2, 1], ["twinkle", "Twinkle speed", 0, 3, 1], ["haze", "Haze", 0, 2, 1]], src: `vec3 scene(vec2 uv){
vec3 col=mix(c2*.34,c1*.52,smoothstep(-.6,.6,uv.y+.12*sin(uv.x*2.+t*.15)));
float hz=fbm(uv*1.6+vec2(t*.03,0.));
col*=.72+.28*K.z+.3*(hz-.5)*K.z;
col+=c3*.06*K.z*smoothstep(.5,.75,hz);
for(int L=0;L<3;L++){float fl=float(L);float sc=3.6+fl*3.1;
vec2 p=uv*sc+vec2(fl*7.3,-t*.02*(fl+1.)),id=floor(p),f=fract(p)-.5;
vec2 h=hash2(id+fl*13.1);
if(h.x>1.-.36*K.x){vec2 q=f-(hash2(id+1.3+fl)-.5)*.44;
float tw=pow(.5+.5*sin(t*K.y*(.8+h.y*2.2)+h.y*40.),2.);
float sz=(.55+.6*h.y)*(.35+.65*tw);
vec2 qa=abs(q)/sz,qd=abs(rot(.7854)*q)/sz;
float cross=exp(-qa.x*qa.x*900.)*exp(-qa.y*9.)+exp(-qa.y*qa.y*900.)*exp(-qa.x*9.);
float diag=(exp(-qd.x*qd.x*1400.)*exp(-qd.y*20.)+exp(-qd.y*qd.y*1400.)*exp(-qd.x*20.))*.45;
float dd=dot(q,q)/(sz*sz);
col+=mix(c3,c1,h.y*.6)*(cross+diag+exp(-dd*420.)*1.2+exp(-dd*40.)*.18)*(.35+.75*tw)*(1.1-fl*.25);}}
return col;}` },
    // Synthwave: a striped sun setting behind a ridge, stars above, and a glowing grid rushing toward you.
    grid: { label: "Retro grid", opts: [["scroll", "Scroll speed", 0, 3, 1], ["glow", "Grid glow", 0, 3, 1], ["sun", "Sun size", 0.4, 2, 1]], src: `vec3 scene(vec2 uv){
float hz=-.06;
vec3 col=mix(c1*.8,c2*.2,smoothstep(hz,.6,uv.y));
col+=vec3(stars(uv*36.,.12))*.55*smoothstep(.12,.5,uv.y);
vec2 sp=vec2(0.,hz+.2);float sr=.2*K.z,sd=length(uv-sp);
float sy=(uv.y-(sp.y-sr))/(2.*sr);
float gap=.6*(1.-sy/.62);
float cut=sy>.62?1.:smoothstep(gap,gap+.08,fract(sy*11.-t*.05));
col=mix(col,mix(c1,c3,smoothstep(0.,1.,sy)),smoothstep(sr,sr-.004,sd)*cut);
col+=c1*exp(-sd*sd*12./(K.z*K.z))*.2;
float mh=hz+.012+.1*pow(fbm3(vec2(uv.x*2.6+3.,1.7)),1.5)*smoothstep(.1,.5,abs(uv.x));
col=mix(col,c2*.07,smoothstep(mh+.003,mh-.003,uv.y)*step(hz,uv.y));
col+=c1*smoothstep(.005,0.,abs(uv.y-mh))*step(hz,uv.y)*.5*K.y*smoothstep(.1,.3,abs(uv.x));
col+=mix(c1,c3,.5)*exp(-abs(uv.y-hz)*38.)*.35*K.y;
if(uv.y<hz){float z=1./(hz-uv.y);float X=uv.x*z,Z=z+t*K.x*.6;
float gx=abs(fract(X*1.6)-.5),gz=abs(fract(Z*.5)-.5);
float w=.02+.012*z;
float line=max(smoothstep(w,w*.3,gx),smoothstep(w,w*.3,gz));
col=mix(c2*.1,c1*.16,exp(-(hz-uv.y)*10.))+mix(c1,c3,.25)*line*exp(-z*.06)*K.y*(1.+.6*a);
col+=c1*exp(-(hz-uv.y)*16.)*.22*K.y+c3*exp(-abs(X)*.5)*exp(-z*.3)*.08;}
return col;}` },
    // Almost nothing: a slow breathing glow, a little fog, a few motes.
    void: { label: "Void (off)", opts: [["glow", "Glow", 0, 4, 1], ["size", "Glow size", 0.3, 3, 1], ["fog", "Fog", 0, 5, 1]], src: `vec3 scene(vec2 uv){
float d=length(uv-(m-.5)*vec2(r.x/r.y,1.));
float fog=fbm(uv*1.6+vec2(t*.03,-t*.02));
vec3 col=vec3(.004)+c1*(.05+.13*a)*K.x*(.85+.15*sin(t*.35))*exp(-d*d*5./(K.y*K.y));
col+=c2*.035*K.z*smoothstep(.3,.8,fog)+c1*.012*K.z*fog;
col+=c3*stars(uv*30.+vec2(0.,t*.01),.06)*.12*K.x;
return col;}` },
  };

  root.BG = { head, tail, legacy, scenes };
})(typeof window !== "undefined" ? window : globalThis);
