import {readFileSync,writeFileSync,readdirSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {inflateSync,deflateSync,crc32} from 'node:zlib';
const root=process.env.MAKEFUN_INPUT_DIR??'/input', out=process.env.MAKEFUN_OUTPUT_DIR??'/output';
const sig=Buffer.from('89504e470d0a1a0a','hex');
function chunk(name,data){
  const b=Buffer.alloc(data.length+12);
  b.writeUInt32BE(data.length);b.write(name,4);data.copy(b,8);
  b.writeUInt32BE(crc32(b.subarray(4,-4)),b.length-4);return b;
}
function compress(file){
  const w=file.readUInt32BE(16),h=file.readUInt32BE(20),segments=[];
  for(let p=8;p<file.length;){
    const len=file.readUInt32BE(p);
    if(file.toString('ascii',p+4,p+8)==='IDAT')segments.push(file.subarray(p+8,p+8+len));
    p+=len+12;
  }
  const raw=inflateSync(Buffer.concat(segments)), rgba=Buffer.alloc(w*h*4);
  for(let y=0;y<h;y++){const p=y*(w*4+1);if(raw[p]!==0)throw Error('Expected unfiltered input');raw.copy(rgba,y*w*4,p+1,p+1+w*4);}
  let grey=true,opaque=true, palette=new Map();
  const indexes=Buffer.alloc(w*h);
  for(let p=0;p<rgba.length;p+=4){
    const r=rgba[p],g=rgba[p+1],b=rgba[p+2],a=rgba[p+3];
    grey&&=r===g && g===b;opaque&&=a===255;
    if(palette){const key=rgba.readUInt32BE(p);let i=palette.get(key);if(i===undefined){i=palette.size;palette.set(key,i);} if(i===256)palette=null;else indexes[p/4]=i;}
  }
  let best;
  function trial(type,bpp,pixels,extras=[]){
    const stride=w*bpp, rows=Array.from({length:5},()=>Buffer.alloc(stride));
    const variants=[Buffer.alloc((stride+1)*h),Buffer.alloc((stride+1)*h),Buffer.alloc((stride+1)*h)];
    for(let y=0;y<h;y++){
      const scores=[0,0,0,0,0], base=y*stride, dest=y*(stride+1);
      for(let x=0;x<stride;x++){
        const v=pixels[base+x], l=x>=bpp?pixels[base+x-bpp]:0, u=y?pixels[base+x-stride]:0, ul=y&&x>=bpp?pixels[base+x-stride-bpp]:0;
        const dl=Math.abs(u-ul),du=Math.abs(l-ul),dc=Math.abs(l+u-2*ul);
        const p=dl<=du&&dl<=dc?l:du<=dc?u:ul;
        const vals=[v,(v-l)&255,(v-u)&255,(v-((l+u)>>1))&255,(v-p)&255];
        for(let t=0;t<5;t++){const q=vals[t];rows[t][x]=q;scores[t]+=Math.min(q,256-q);}
      }
      const adaptive=scores.indexOf(Math.min(...scores));
      for(const [j,t] of [adaptive,4,0].entries()){variants[j][dest]=t;rows[t].copy(variants[j],dest+1);}
    }
    const hdr=Buffer.alloc(13);
    hdr.writeUInt32BE(w);hdr.writeUInt32BE(h,4);hdr[8]=8;hdr[9]=type;
    for(const layout of variants)for(const strategy of [0,1]){
      const z=deflateSync(layout,{level:9,memLevel:9,strategy});
      const png=Buffer.concat([sig,chunk('IHDR',hdr),...extras,chunk('IDAT',z),chunk('IEND',Buffer.alloc(0))]);
      if(!best||png.length<best.length)best=png;
    }
  }
  const reduced=grey?[0,...(opaque?[]:[3])]:opaque?[0,1,2]:[0,1,2,3];
  const pixels=Buffer.alloc(w*h*reduced.length);
  for(let i=0,p=0;i<rgba.length;i+=4)for(const c of reduced)pixels[p++]=rgba[i+c];
  trial(grey?(opaque?0:4):(opaque?2:6),reduced.length,pixels);
  if(reduced.length!==4)trial(6,4,rgba);
  if(palette){
    const colors=Buffer.alloc(palette.size*3),alpha=Buffer.alloc(palette.size);
    let last=-1;
    for(const [key,i] of palette){colors[i*3]=key>>>24;colors[i*3+1]=key>>>16;colors[i*3+2]=key>>>8;alpha[i]=key;if(alpha[i]!==255)last=i;}
    trial(3,1,indexes,[chunk('PLTE',colors),...(last<0?[]:[chunk('tRNS',alpha.subarray(0,last+1))])]);
  }
  return best;
}
for(const id of readdirSync(root).filter(name=>/^i\d{3}$/.test(name)).sort()){
  const dir=join(out,id);mkdirSync(dir,{recursive:true});
  writeFileSync(join(dir,'image.png'),compress(readFileSync(join(root,id,'image.png'))));
}
