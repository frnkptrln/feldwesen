#include <metal_stdlib>
using namespace metal;

// Layout 16→96→80→8, including one bias per hidden/output unit.
constant uint NP = 10040;
constant uint PERIOD = 32;
struct Args { uint n, offset, seed, tick, gw, gh, test, pad; };
struct Cell {
    float2 xy, vel;
    float energy, angle;
    uint clade, life, age, generation, alive, noise;
    float4 steer;        // heading, turn, division gate, investment
    float4 secretion;    // signed trail mix, secretion rate
};
struct Count { atomic_uint empty, fertile, births, deaths; };
struct Ink { atomic_int r, g, b, food; };
struct Brush { float2 xy; float radius; uint tool; };
uint mixu(uint z) {
    z ^= z >> 16; z *= 0x7feb352du; z ^= z >> 15;
    z *= 0x846ca68bu; return z ^ (z >> 16);
}
float rand01(uint z) { return float(mixu(z) >> 8) * (1.0f/16777216.0f); }
uint idx(int2 p, constant Args &a) {
    int2 size=int2(a.gw,a.gh);
    p=(p+size)%size; return uint(p.y)*a.gw+uint(p.x);
}
float source(float2 p,float t) {
    constexpr float tau=6.283185307f;
    float2 u=p*tau;
    return 0.10f+0.68f*pow(0.5f+0.5f*sin(2.0f*u.x+t+1.5f*sin(u.y)),4.0f)
                +0.18f*(0.5f+0.5f*cos(3.0f*u.y-2.0f*u.x-0.6f*t));
}
kernel void seedField(device float4 *f [[buffer(0)]],constant Args &a [[buffer(1)]],
                      uint i [[thread_position_in_grid]]) {
    if(i>=a.gw*a.gh) return;
    float2 p=(float2(i%a.gw,i/a.gw)+0.5f)/float2(a.gw,a.gh);
    f[i]=float4(0,0,0,source(p,0));
}
kernel void seedGenome(device uint *genes [[buffer(0)]],constant Args &a [[buffer(1)]],
                       uint group [[threadgroup_position_in_grid]],uint lane [[thread_index_in_threadgroup]]) {
    if(group>=a.n) return;
    uint key=mixu(a.seed^(a.offset+group)*0x9e3779b9u);
    for(uint j=lane;j<NP/4;j+=64) genes[group*(NP/4)+j]=mixu(key+j*0x9e3779b9u);
}
// Eight historical positions per slot, each packed to two normalized 16-bit coordinates.
uint packTrack(float2 xy) {
    uint x=uint(xy.x*65535.0f+0.5f);
    uint y=uint(xy.y*65535.0f+0.5f);
    return x|(y<<16);
}
float2 unpackTrack(uint p) {
    return float2(p&65535u,p>>16)*(1.0f/65535.0f);
}
void startTrack(device uint *track, float2 xy) {
    uint origin=packTrack(xy);
    for(uint j=0;j<8;j++)track[j]=origin;
}
kernel void seedCells(device Cell *cells [[buffer(0)]],device uint *tracks [[buffer(1)]],
                      constant Args &a [[buffer(2)]],
                      uint i [[thread_position_in_grid]]) {
    if(i>=a.n)return;
    uint k=mixu(a.seed^(a.offset+i)*0x9e3779b9u);
    Cell c;
    uint patch=mixu(k+9)%47;
    uint p=mixu(a.seed+patch*957u);
    c.clade=uint(8*rand01(p+21)); c.noise=k; c.alive=1;
    c.angle=6.2831853f*rand01(k+4);
    float d=0.015f+0.115f*pow(rand01(k+5),1.6f);
    float2 cen=float2(rand01(p+2),rand01(p+3));
    float tilt=6.2831853f*rand01(p+17);
    float2 axis=float2(cos(tilt),sin(tilt));
    float2 delta=d*(axis*cos(c.angle)+float2(-axis.y,axis.x)*sin(c.angle)*(0.16f+0.5f*rand01(p+6)));
    c.xy=fract(cen+delta+2.0f);
    if((k&7)==0) c.xy=float2(rand01(k+16),rand01(k+17));
    c.angle+=tilt+1.0f; c.vel=float2(cos(c.angle),sin(c.angle))*0.55f;
    c.life=400u+uint(1200.0f*rand01(k+7));
    c.age=uint(rand01(k+6)*float(c.life)); c.generation=0;
    c.energy=0.55f+rand01(k+8)*0.95f;
    c.steer=float4(0,0,0,0); c.secretion=float4(0,0,0,0);
    cells[i]=c;
    startTrack(tracks+8u*i,c.xy);
}
// One group evaluates one complete network. Neurons within a layer run in parallel.
kernel void decide(device Cell *cells [[buffer(0)]],device const char *genome [[buffer(1)]],
                   device const float4 *f [[buffer(2)]], constant Args &a [[buffer(3)]],
                   uint g [[threadgroup_position_in_grid]],uint lane [[thread_index_in_threadgroup]]) {
    uint i=g*PERIOD+(a.tick%PERIOD); if(i>=a.n||!cells[i].alive)return;
    threadgroup float input[16],hidden[96],last[80],out[8];
    if(lane==0) {
        Cell c=cells[i]; int2 q=int2(c.xy*float2(a.gw,a.gh));
        float4 m=f[idx(q,a)],dx=(f[idx(q+int2(1,0),a)]-f[idx(q-int2(1,0),a)])*3.0f;
        float4 dy=(f[idx(q+int2(0,1),a)]-f[idx(q-int2(0,1),a)])*3.0f;
        for(uint j=0;j<4;j++){input[j]=m[j];input[4+j]=dx[j];input[8+j]=dy[j];}
        input[12]=c.vel.x; input[13]=c.vel.y; input[14]=c.energy-1.0f; input[15]=float(c.age)/float(c.life);
    }
    threadgroup_barrier(mem_flags::mem_threadgroup);
    device const char *w=genome+i*NP;
    for(uint j=lane;j<96;j+=64){
        float v=float(w[1536+j])*0.003f;
        for(uint k=0;k<16;k++) v+=input[k]*float(w[k*96+j])*0.0040f;
        hidden[j]=tanh(v);
    }
    threadgroup_barrier(mem_flags::mem_threadgroup);
    for(uint j=lane;j<80;j+=64){
        float v=float(w[9312+j])*0.0026f;
        for(uint k=0;k<96;k++)v+=hidden[k]*float(w[1632+k*80+j])*0.00195f;
        last[j]=tanh(v);
    }
    threadgroup_barrier(mem_flags::mem_threadgroup);
    if(lane<8){
        float v=float(w[10032+lane])*0.003f;
        for(uint k=0;k<80;k++)v+=last[k]*float(w[9392+k*8+lane])*0.0022f;
        out[lane]=tanh(v);
    }
    threadgroup_barrier(mem_flags::mem_threadgroup);
    if(lane==0){cells[i].steer=float4(out[0],out[1],out[2],out[3]);
                 cells[i].secretion=float4(out[4],out[5],out[6],out[7]);}
}
float3 affinity(uint c) {
    switch(c%8){case 0:return float3(1,0.1,-0.32); case 1:return float3(0.9,0.45,-0.3);
    case 2:return float3(0,1,0.15);case 3:return float3(0.12,0.9,0.6);
    case 4:return float3(0.21,-0.18,1);case 5:return float3(0.75,-0.12,0.8);
    case 6:return float3(-0.3,0.6,0.8);default:return float3(0.5,0.7,-0.4);}
}
kernel void advance(device Cell *cells [[buffer(0)]],device const float4 *f [[buffer(1)]],
                    device Ink *ink [[buffer(2)]],device Count &tot [[buffer(3)]],
                    device uint *emptyList [[buffer(4)]], device uint *parentList [[buffer(5)]],
                    device uint *tracks [[buffer(6)]],constant Args &a [[buffer(7)]],uint i [[thread_position_in_grid]]) {
    if(i>=a.n)return; Cell c=cells[i];
    // A manually cut particle leaves the field before secretion and feeding.
    if(c.alive && c.energy<=0.0f){
        c.alive=0; cells[i]=c; atomic_fetch_add_explicit(&tot.deaths,1u,memory_order_relaxed);
    }
    if(c.alive){
        float2 size=float2(a.gw,a.gh);
        int2 q=int2(c.xy*size); uint at=idx(q,a); float4 field=f[at];
        float4 dx=f[idx(q+int2(1,0),a)]-f[idx(q-int2(1,0),a)];
        float4 dy=f[idx(q+int2(0,1),a)]-f[idx(q-int2(0,1),a)];
        float3 chem=affinity(c.clade);
        float4 follow=float4(chem*(3.1f+1.9f*c.steer.y),1.8f);
        float2 grad=float2(dot(dx,follow),dot(dy,follow));
        float j=rand01(c.noise+a.tick*637u)-0.5f;
        c.angle+=clamp(0.21f*dot(grad,float2(-sin(c.angle),cos(c.angle)))+
              0.014f*c.steer.x+0.115f*j,-0.31f,0.31f);
        float2 heading=float2(cos(c.angle),sin(c.angle));
        c.vel=mix(c.vel,heading*(0.46f+0.21f*c.steer.y),0.22f);
        c.xy=fract(c.xy+c.vel/size+1.0f);
        float feed=min(0.012f,field.w*0.027f)/(1.0f+1.1f*dot(abs(field.xyz),float3(1.0f)));
        float strength=0.2f+0.28f*(1.0f+c.secretion.w);
        c.energy+=feed-0.0046f-0.0010f*strength; c.energy=min(2.35f,c.energy);
        int3 write=int3((chem+0.62f*c.secretion.xyz)*strength*92.0f);
        atomic_fetch_add_explicit(&ink[at].r,write.x,memory_order_relaxed);
        atomic_fetch_add_explicit(&ink[at].g,write.y,memory_order_relaxed);
        atomic_fetch_add_explicit(&ink[at].b,write.z,memory_order_relaxed);
        atomic_fetch_add_explicit(&ink[at].food,int(feed*7000.0f),memory_order_relaxed);
        c.age++;
        bool died=(c.energy<0.06f||c.age>=c.life);
        if(a.test&&a.tick==0)died=(i==0);
        if(died){c.alive=0;atomic_fetch_add_explicit(&tot.deaths,1u,memory_order_relaxed);}
        else{
            bool split=c.energy>(1.48f-0.18f*c.steer.z)&&c.age>48;
            if(a.test&&a.tick==0)split=(i==1);
            if(split)parentList[atomic_fetch_add_explicit(&tot.fertile,1u,memory_order_relaxed)]=i;
        }
        if(c.alive && (a.tick+1u)%3u==0u) {
            tracks[8u*i+(((a.tick+1u)/3u)&7u)]=packTrack(c.xy);
        }
        cells[i]=c;
    }
    if(!c.alive)emptyList[atomic_fetch_add_explicit(&tot.empty,1u,memory_order_relaxed)]=i;
}
kernel void divide(device Cell *cells [[buffer(0)]],device char *genes [[buffer(1)]],
                   device Count &tot [[buffer(2)]],device const uint *emptyList [[buffer(3)]],
                   device const uint *parentList [[buffer(4)]],device uint *tracks [[buffer(5)]],
                   constant Args &a [[buffer(6)]],
                   uint g [[threadgroup_position_in_grid]],uint lane [[thread_index_in_threadgroup]]) {
    uint e=atomic_load_explicit(&tot.empty,memory_order_relaxed),
         p=atomic_load_explicit(&tot.fertile,memory_order_relaxed);
    if(g>=min(e,p))return;
    uint child=emptyList[g], parent=parentList[g],key=mixu(a.seed^(a.offset+parent)^(a.tick*9176u)^child);
    for(uint j=lane;j<NP;j+=64){
        int v=genes[parent*NP+j];uint h=mixu(key+j*0x9e3779b9u);
        if((h&255u)==0u) v=clamp(v+int((h>>8)%31u)-15,-128,127);
        genes[child*NP+j]=char(v);
    }
    if(lane==0){
        Cell c=cells[parent];float fraction=0.44f+0.11f*c.steer.w;
        float childEnergy=c.energy*fraction;
        cells[parent].energy=c.energy-childEnergy;
        c.energy=childEnergy; c.age=0;c.generation++;
        c.noise=key;c.life=uint(clamp(int(c.life)+int(mixu(key+2)%35u)-17,350,2600));
        c.angle+=3.14159f+1.5f*(rand01(key+3)-0.5f);
        c.vel=float2(cos(c.angle),sin(c.angle))*0.5f;
        c.xy=fract(c.xy+2.1f*c.vel/float2(a.gw,a.gh)+1.0f);
        cells[child]=c;
        startTrack(tracks+8u*child,c.xy);
        atomic_fetch_add_explicit(&tot.births,1u,memory_order_relaxed);
    }
}
kernel void diffuse(device const float4 *prev [[buffer(0)]],device float4 *next [[buffer(1)]],
                    device Ink *ink [[buffer(2)]],constant Args &a [[buffer(3)]],
                    uint i [[thread_position_in_grid]]) {
    if(i>=a.gw*a.gh)return;int2 q=int2(i%a.gw,i/a.gw);
    float4 m=prev[i], around=prev[idx(q+int2(0,1),a)]+prev[idx(q-int2(0,1),a)]+
        prev[idx(q+int2(1,0),a)]+prev[idx(q-int2(1,0),a)];
    float3 add=float3(atomic_load_explicit(&ink[i].r,memory_order_relaxed),
                      atomic_load_explicit(&ink[i].g,memory_order_relaxed),
                      atomic_load_explicit(&ink[i].b,memory_order_relaxed));
    float eaten=float(atomic_load_explicit(&ink[i].food,memory_order_relaxed))/7000.0f;
    float2 uv=(float2(q)+0.5f)/float2(a.gw,a.gh);
    float target=source(uv,float(a.tick)*0.0009f);
    next[i]=float4(clamp(m.xyz*0.968f+(around.xyz-4.0f*m.xyz)*0.14f+0.00105f*add,-4.0f,4.0f),
             clamp(m.w+0.09f*(around.w-4.0f*m.w)+0.03f*(target-m.w)-eaten,0.0f,1.0f));
}
kernel void editField(device float4 *field [[buffer(0)]], constant Args &a [[buffer(1)]],
                      constant Brush &b [[buffer(2)]],uint i [[thread_position_in_grid]]) {
    if(i>=a.gw*a.gh)return;
    float2 uv=(float2(i%a.gw,i/a.gw)+0.5f)/float2(a.gw,a.gh), d=abs(uv-b.xy);
    d=min(d,1.0f-d)*float2(float(a.gw)/float(a.gh),1);
    if(length(d)<b.radius){float4 v=field[i];if(b.tool==1)v.w=1;else v.xyz=float3(0);field[i]=v;}
}
kernel void cutCells(device Cell *cells [[buffer(0)]],constant Args &a [[buffer(1)]],
                     constant Brush &b [[buffer(2)]],uint i [[thread_position_in_grid]]) {
    if(i>=a.n)return;float2 d=abs(cells[i].xy-b.xy);
    d=min(d,1.0f-d)*float2(float(a.gw)/float(a.gh),1);
    if(length(d)<b.radius)cells[i].energy=0;
}
struct VOut {float4 pos [[position]];float size [[point_size]];float4 color;};
vertex VOut points(device const Cell *cells [[buffer(0)]],constant float &pointSize [[buffer(1)]],
                   constant float4 &camera [[buffer(2)]], uint i [[vertex_id]]) {
    Cell c=cells[i];VOut o;
    float3 colors[8]={float3(.17,1,.74),float3(.69,.96,.21),float3(.98,.35,.12),float3(1,.73,.18),
        float3(.67,.48,.97),float3(.99,.38,.68),float3(.25,.71,1),float3(.87,.98,.87)};
    float3 col=colors[c.clade&7u];float bright=0.48f+0.48f*min(c.energy,1.5f);
    float2 displacement=fract(c.xy-camera.xy+0.5f)-0.5f;
    o.pos=float4(displacement*camera.z*float2(2,-2),0,1);
    if(!c.alive)o.pos.x=4;
    o.size=clamp(pointSize*camera.z*(0.83f+0.24f*min(1.5f,c.energy)),1.0f,46.0f);
    o.color=float4(col*bright,0.85f);return o;
}
fragment float4 paint(VOut o [[stage_in]],float2 coord [[point_coord]]) {
    float d=length(coord-0.5f)*2.0f; float a=1.0f-smoothstep(0.23f,1.0f,d);
    return float4(o.color.rgb,a*o.color.a);
}

struct FieldView {
    float4 pos [[position]];
    float2 uv;
};

vertex FieldView fieldScreen(uint i [[vertex_id]]) {
    // An oversized triangle covers the viewport with UV (0,0) at the top left.
    float2 uv=float2(i==1 ? 2.0f : 0.0f,i==2 ? 2.0f : 0.0f);
    FieldView o;
    o.pos=float4(uv*float2(2,-2)+float2(-1,1),0,1);
    o.uv=uv;
    return o;
}

float4 readField(device const float4 *field, float2 xy, uint2 size, thread float3 &slope) {
    // Grid values belong to cell centers. Interpolation also spans both torus seams.
    float2 q=fract(xy)*float2(size)-0.5f;
    int2 base=int2(floor(q));
    uint x0=base.x<0 ? size.x-1u : uint(base.x);
    uint y0=base.y<0 ? size.y-1u : uint(base.y);
    uint x1=x0+1u==size.x ? 0u : x0+1u;
    uint y1=y0+1u==size.y ? 0u : y0+1u;
    float2 t=fract(q);
    float4 a=field[y0*size.x+x0], b=field[y0*size.x+x1];
    float4 c=field[y1*size.x+x0], d=field[y1*size.x+x1];
    float4 top=mix(a,b,t.x), bottom=mix(c,d,t.x);
    slope=0.81f*mix((b-a).xyz,(d-c).xyz,t.y)-0.58f*(bottom-top).xyz;
    return mix(top,bottom,t.y);
}

fragment float4 fieldPaint(FieldView in [[stage_in]], device const float4 *field [[buffer(0)]],
                           constant float4 &camera [[buffer(1)]], constant uint4 &cfg [[buffer(2)]]) {
    float2 xy=camera.xy+(in.uv-0.5f)/camera.z;
    float3 slope;
    float4 value=readField(field,xy,cfg.xy,slope);
    if(cfg.z==3u) {
        // Optical relief follows the directional derivative of the three measured chemicals.
        float3 mag=abs(value.xyz);
        float density=dot(mag,float3(0.52f,0.73f,0.58f));
        float3 dye=mag.x*float3(.46f,.13f,.055f)+mag.y*float3(.035f,.37f,.29f)
                  +mag.z*float3(.20f,.12f,.43f);
        float3 medium=dye/(1.0f+density);
        float light=dot(abs(slope),float3(.46f,.70f,.54f));
        float edge=light/(.29f+light);
        float shoulder=1.0f-smoothstep(.015f,.10f,abs(density/(.8f+density)-.48f));
        float3 base=float3(.008f,.015f,.031f)+value.w*float3(.004f,.010f,.012f);
        return float4(base+medium*(.56f+1.07f*edge)+
                       float3(.05f,.11f,.105f)*edge*(.55f+.45f*shoulder),1);
    }
    float3 dark=float3(0.014f,0.022f,0.029f);
    if(cfg.z==2u){
        float v=clamp(value.w,0.0f,1.0f);
        float3 green=mix(dark,float3(0.03f,0.49f,0.42f),smoothstep(0.0f,0.58f,v));
        float3 gold=mix(green,float3(0.99f,0.88f,0.44f),smoothstep(0.38f,1.0f,v));
        return float4(gold,1.0f);
    }
    float3 positive=max(value.xyz,float3(0));
    float3 negative=max(-value.xyz,float3(0));
    float3 glow=positive.x*float3(0.04f,1.0f,0.55f)+positive.y*float3(1.0f,0.35f,0.04f)
               +positive.z*float3(0.48f,0.26f,1.0f)+negative.x*float3(1.0f,0.12f,0.47f)
               +negative.y*float3(0.05f,0.57f,1.0f)+negative.z*float3(0.93f,0.82f,0.09f);
    return float4(dark+(1.0f-dark)*glow/(0.38f+glow),1.0f);
}

// Optical palette is shared by cells and their tracked paths.
float3 emission(uint clade) {
    switch(clade&7u) {
    case 0:return float3(.11f,.95f,.75f);
    case 1:return float3(1.0f,.49f,.13f);
    case 2:return float3(.48f,.91f,.35f);
    case 3:return float3(1.0f,.28f,.16f);
    case 4:return float3(.55f,.40f,.97f);
    case 5:return float3(1.0f,.74f,.28f);
    case 6:return float3(.22f,.75f,1.0f);
    default:return float3(.95f,.40f,.67f);
    }
}

struct RibbonVertex {
    float4 position [[position]];
    float3 color;
    float2 edgeAndStrength;
};

float2 pathPoint(device const uint *track,float2 live,uint time,uint head) {
    return time==0u?live:unpackTrack(track[(head+9u-time)&7u]);
}

vertex RibbonVertex pathRibbon(device const Cell *cells [[buffer(0)]],
                               device const uint *tracks [[buffer(1)]],
                               constant float4 &camera [[buffer(2)]],
                               constant float4 &view [[buffer(3)]],
                               constant uint4 &settings [[buffer(4)]],
                               uint vertexID [[vertex_id]],uint instanceID [[instance_id]]) {
    // 9 stations, current position plus 8 exposures. Each station has two feathered edges.
    uint slot=instanceID*settings.y;
    device const Cell &c=cells[slot];
    RibbonVertex out;
    out.position=float4(3,3,0,1);out.color=float3(0);out.edgeAndStrength=float2(0);
    if(!c.alive)return out;
    uint t=vertexID>>1;
    float2 head=fract(c.xy-camera.xy+0.5f)-0.5f;
    device const uint *history=tracks+8u*slot;
    float2 p=pathPoint(history,c.xy,t,settings.x);
    float2 previous=pathPoint(history,c.xy,t>0u?t-1u:0u,settings.x);
    float2 next=pathPoint(history,c.xy,min(t+1u,8u),settings.x);
    // Unwrap the short path relative to its head before projecting it into the camera.
    float2 relative=fract(p-c.xy+0.5f)-0.5f;
    float2 clip=(head+relative)*float2(2,-2)*camera.z;
    float2 tangent=(fract(previous-next+0.5f)-0.5f)*view.xy;
    float magnitude=length(tangent);
    float2 normal=float2(-tangent.y,tangent.x)/max(magnitude,0.00001f);
    float ageWeight=1.0f-float(t)/8.0f;
    float side=(vertexID&1u)?1.0f:-1.0f;
    float radius=clamp(view.x/1500.0f,.72f,1.65f)*(0.47f+0.41f*ageWeight)*
                 (1.0f+.08f*camera.z);
    out.position=float4(clip+normal*side*radius*float2(2,-2)/view.xy,0,1);
    out.color=emission(c.clade);
    out.edgeAndStrength=float2(side,ageWeight*(.30f+.17f*min(c.energy,1.5f)));
    return out;
}

fragment float4 exposePath(RibbonVertex in [[stage_in]]) {
    float feather=1.0f-smoothstep(.12f,1.0f,abs(in.edgeAndStrength.x));
    return float4(in.color,feather*in.edgeAndStrength.y);
}

struct BodyVertex {
    float4 position [[position]];
    float size [[point_size]];
    float3 color;
    float2 axis;
    float4 traits; // shape variation, metabolic energy, age, point size in pixels
};

vertex BodyVertex cellBody(device const Cell *cells [[buffer(0)]],constant float4 &camera [[buffer(2)]],
                           constant float4 &view [[buffer(3)]],uint slot [[vertex_id]]) {
    device const Cell &c=cells[slot];
    BodyVertex out;
    float2 xy=fract(c.xy-camera.xy+0.5f)-0.5f;
    out.position=float4(xy*float2(2,-2)*camera.z,0,1);
    if(!c.alive)out.position.x=4;
    float energy=clamp(c.energy/1.8f,0.0f,1.0f);
    float trait=float(c.noise&255u)/255.0f;
    float stage=float(c.age)/float(c.life);
    float size=clamp(view.z*.97f,2.35f,10.0f)*camera.z*(.83f+.27f*energy+.14f*trait);
    out.size=clamp(size,2.0f,90.0f);
    out.traits=float4(trait,energy,stage,out.size);
    float2 axis=c.vel*view.zw;
    out.axis=axis/max(length(axis),.00001f);
    out.color=emission(c.clade);
    return out;
}

fragment float4 exposeCell(BodyVertex in [[stage_in]],float2 coord [[point_coord]]) {
    float2 uv=coord*2.0f-1.0f;
    float2 normal=float2(-in.axis.y,in.axis.x);
    float u=dot(uv,in.axis),v=dot(uv,normal);
    float trait=in.traits.x, energy=in.traits.y, age=in.traits.z;
    float width=mix(.36f,.57f,trait);
    float bend=(trait-.5f)*.28f*(1.0f-2.0f*u*u);
    float axial=u/.87f, radial=(v-bend)/width;
    float distance=length(float2(axial,radial));
    float aa=clamp(2.3f/in.traits.w,0.026f,0.45f);
    float cover=1.0f-smoothstep(.95f-aa,1.0f+aa,distance);
    float halo=1.0f-smoothstep(.68f,1.38f,distance);
    // Subpixel cells remain bright directional beads. Larger cells resolve into compartments.
    if(in.traits.w<6.0f){
        float center=1.0f-smoothstep(.0f,1.03f,distance);
        return float4(mix(in.color,float3(.94f,1.0f,.89f),.29f*center)*(0.76f+.22f*energy),
                      clamp(cover*.94f+.11f*halo,0.0f,1.0f));
    }
    float rim=1.0f-smoothstep(.018f+aa*.25f,.15f+aa,abs(distance-.82f));
    float back=1.0f-smoothstep(.02f,.18f+aa,abs(distance-.61f));
    float interior=(1.0f-smoothstep(.1f,.83f,distance))*(.09f+.035f*age);
    // A stylized nucleoid and two storage bodies encode inherited shape, age and available energy.
    float nucleus=length(float2((axial+.17f-.16f*trait)*3.7f,(radial+.04f)*2.30f));
    float nucleoid=1.0f-smoothstep(.15f,.93f+aa,nucleus);
    float a=length(float2((axial-.44f)*9.2f,(radial+.15f-.13f*age)*5.6f));
    float b=length(float2((axial+.55f)*10.0f,(radial-.14f)*5.9f));
    float granules=(1.0f-smoothstep(.22f,1.0f+aa,a))+
                   (1.0f-smoothstep(.22f,1.0f+aa,b))*(.32f+.62f*energy);
    float sheen=clamp(.69f-.27f*radial-.14f*axial,.22f,1.15f);
    float emissionLevel=.16f+interior+.83f*rim*sheen+.14f*back+
                        .54f*nucleoid+.66f*granules;
    float3 color=in.color*emissionLevel+float3(.94f,.97f,.77f)*
                (.16f*nucleoid+.35f*granules+.13f*rim*sheen);
    float alpha=clamp(cover*.90f+.18f*halo,0.0f,1.0f);
    return float4(color,alpha);
}
