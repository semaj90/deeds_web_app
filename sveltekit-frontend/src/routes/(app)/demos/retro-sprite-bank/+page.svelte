<script lang="ts">
  import { onMount } from 'svelte';
  import { Dialog } from 'bits-ui';
  import * as THREE from 'three';
  import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
  import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
  import { sha256BytesHexSync } from '$lib/reconstruction/sha256-sync-v1';
  import { SharedTextureRegistryV1 } from '$lib/reconstruction/shared-texture-registry-v1';
  import { acquireSpriteMipV1 } from '$lib/reconstruction/retro-sprite-runtime-proposal-v1';
  import { buildSpritePyramidV1, SPRITE_SIZES_V1, type SpritePyramidV1,
    type SpriteSizeV1 } from '$lib/spatial/retro-sprite-mip-proposal-v1';

  type Backend = 'webgl2' | 'webgpu';
  type Renderer = THREE.WebGLRenderer | import('three/webgpu').WebGPURenderer;
  let host: HTMLDivElement = $state()!;
  let mode = $state<Backend>('webgl2');
  let status = $state('Initializing preview');
  let expanded = $state(false);
  let size = $state<SpriteSizeV1>(64);
  let pyramid = $state<SpritePyramidV1 | null>(null);
  let stats = $state({hits:0,misses:0,estimatedGpuBytes:0});
  let names = $state<string[]>([]);
  let dropped = $state(false);
  let busy = $state(false);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(45,1,0.05,100);
  const registry = new SharedTextureRegistryV1(4*1024*1024);
  const placed = new THREE.Group();
  const sprite = new THREE.Mesh<THREE.PlaneGeometry,THREE.Material>(new THREE.PlaneGeometry(2,2),new THREE.MeshStandardMaterial());
  let renderer:Renderer | undefined;
  let controls:OrbitControls | undefined;
  let nodeMaterial:typeof import('three/webgpu').MeshStandardNodeMaterial | undefined;
  let textureNode:typeof import('three/tsl').texture | undefined;
  let held:ReturnType<typeof acquireSpriteMipV1> | undefined;
  let generation=0, frame=0, raf=0, live=false;
  let spriteSource:Uint8Array = syntheticSprite();
  let sources:{name:string; bytes:Uint8Array; offset:[number,number,number]}[]=[];
  const sessionLimit=32*1024*1024;

  function base64(bytes:Uint8Array):string {
    let binary='';
    for(let i=0;i<bytes.length;i+=16384) binary+=String.fromCharCode(...bytes.subarray(i,i+16384));
    return btoa(binary);
  }
  function decodeSource(data:unknown,sha:unknown):Uint8Array {
    if(typeof data!=='string'||typeof sha!=='string'||data.length>Math.ceil(sessionLimit/3)*4)
      throw new Error('Invalid embedded source');
    const raw=atob(data),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
    if(sha256BytesHexSync(bytes)!==sha)throw new Error('Source integrity mismatch');
    return bytes;
  }
  function saveSession():void {
    try{
      const doc={schema:'atlas.retro-preview-session.v1',status:'PROPOSAL_ONLY',size,
        camera:camera.position.toArray(),target:controls?.target.toArray()??[0,0.75,0],
        sprite:{bytes:base64(spriteSource),sha256:sha256BytesHexSync(spriteSource)},
        meshes:sources.map(s=>({name:s.name,offset:s.offset,bytes:base64(s.bytes),sha256:sha256BytesHexSync(s.bytes)}))};
      const url=URL.createObjectURL(new Blob([JSON.stringify(doc)],{type:'application/json'}));
      const a=document.createElement('a');a.href=url;a.download='atlas-retro-preview.json';a.click();
      window.setTimeout(()=>URL.revokeObjectURL(url),1000);
      status='Local preview download requested (not a case revision)';
    }catch(e){status=String(e);}
  }
  function vec3(value:unknown):[number,number,number] {
    if(!Array.isArray(value)||value.length!==3||!value.every(v=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<1e6))
      throw new Error('Invalid transform');
    return [value[0],value[1],value[2]];
  }
  async function reopenSession(file:File):Promise<void> {
    if(file.size>48*1024*1024)throw new Error('Session exceeds 48 MiB JSON limit');
    const doc=JSON.parse(await file.text());
    if(doc?.schema!=='atlas.retro-preview-session.v1'||!SPRITE_SIZES_V1.includes(doc.size)
      ||!Array.isArray(doc.meshes)||doc.meshes.length>64)throw new Error('Unsupported local session');
    const pos=vec3(doc.camera),target=vec3(doc.target);
    const rgba=decodeSource(doc.sprite?.bytes,doc.sprite?.sha256);
    const nextPyramid=buildSpritePyramidV1({direction:0,lighting:'day',rgba});
    const nextGroup=new THREE.Group();
    const nextSources:typeof sources=[];
    let total=rgba.length;
    try{
      for(const item of doc.meshes){
        if(typeof item?.name!=='string'||item.name.length>255)throw new Error('Invalid mesh name');
        const offset=vec3(item.offset),bytes=decodeSource(item.bytes,item.sha256);
        total+=bytes.length;if(total>sessionLimit)throw new Error('Session payload exceeds 32 MiB');
        const buffer=bytes.slice().buffer as ArrayBuffer;
        validateGlb(buffer);
        const result=await new GLTFLoader().parseAsync(buffer,'');
        result.scene.position.add(new THREE.Vector3(...offset));nextGroup.add(result.scene);
        nextSources.push({name:item.name,offset,bytes});
      }
      if(!live){disposeObject(nextGroup);return;}
      disposeObject(placed);placed.clear();
      while(nextGroup.children.length)placed.add(nextGroup.children[0]);
      sources=nextSources;names=sources.map(s=>s.name);
      spriteSource=rgba;pyramid=nextPyramid;size=doc.size;
      camera.position.set(...pos);controls?.target.set(...target);camera.lookAt(...target);
      refresh();status='Reopened and verified local session';
    }catch(e){disposeObject(nextGroup);throw e;}
  }

  function syntheticSprite():Uint8Array {
    const rgba = new Uint8Array(64*64*4);
    for(let y=0;y<64;y++) for(let x=0;x<64;x++){
      const leaf=((x-32)/23)**2+((y-23)/19)**2<1;
      const trunk=x>=29&&x<=35&&y>=30&&y<=59;
      if(!leaf&&!trunk) continue;
      const tone=leaf ? 45+Math.floor((x+y)/16)*13 : 92;
      rgba.set(leaf?[tone,Math.min(190,tone+62),58,255]:[tone,62,39,255],(y*64+x)*4);
    }
    return rgba;
  }

  function refresh():void {
    if(!pyramid) return;
    const mip=pyramid.levels.find(v=>v.size===size);
    if(!mip) return;
    const next=acquireSpriteMipV1(registry,mip,'public-template',frame);
    const old=sprite.material;
    if(mode==='webgpu'&&nodeMaterial&&textureNode) {
      const material=new nodeMaterial({map:next.texture,alphaTest:0.5,side:THREE.DoubleSide});
      material.colorNode=textureNode(next.texture).rgb;
      // Map alpha is retained through the standard node material's map handling.
      material.opacityNode=textureNode(next.texture).a;
      sprite.material=material;
    } else {
      sprite.material=new THREE.MeshStandardMaterial({map:next.texture,alphaTest:0.5,side:THREE.DoubleSide});
    }
    old.dispose();
    held?.release(); held=next;
    registry.evictToBudget();
    const current=registry.stats();stats={hits:current.hits,misses:current.misses,estimatedGpuBytes:current.estimatedGpuBytes};
  }

  function resize():void {
    if (!renderer||!host) return;
    const w=Math.max(1,host.clientWidth),h=Math.max(1,host.clientHeight);
    renderer.setSize(w,h);
    camera.aspect=w/h;camera.updateProjectionMatrix();
  }

  async function changeBackend(next:Backend):Promise<void> {
    const token=++generation;
    mode=next;status='Requesting '+next;
    controls?.dispose();controls=undefined;
    if(renderer){renderer.dispose();renderer.domElement.remove();renderer=undefined;}
    let candidate:Renderer | undefined;
    try {
      if(next==='webgpu') {
        const gpu=await import('three/webgpu');
        const tsl=await import('three/tsl');
        const r=new gpu.WebGPURenderer({antialias:true});
        candidate=r;
        await r.init();
        if(!live||token!==generation){r.dispose();return;}
        nodeMaterial=gpu.MeshStandardNodeMaterial;
        textureNode=tsl.texture;
      } else {
        const canvas=document.createElement('canvas');
        const context=canvas.getContext('webgl2',{antialias:true});
        if(!context) throw new Error('WebGL2 context unavailable');
        candidate=new THREE.WebGLRenderer({canvas,context,antialias:true});
      }
      if(!live||token!==generation){candidate.dispose();return;}
      renderer=candidate;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio,2));
      host.appendChild(renderer.domElement);
      controls=new OrbitControls(camera,renderer.domElement);
      controls.target.set(0,0.75,0);controls.enableDamping=true;
      resize();refresh();
      status=next==='webgpu'?'WebGPU renderer requested (backend may fall back)':'WebGL2 initialized';
    } catch(e) {
      candidate?.dispose();
      if(token===generation&&live){
        renderer?.domElement.remove();renderer=undefined;status=String(e);
      }
    }
  }

  function validateGlb(buffer:ArrayBuffer):void {
    if(buffer.byteLength<20) throw new Error('Short GLB');
    const view=new DataView(buffer);
    if(view.getUint32(0,true)!==0x46546c67||view.getUint32(4,true)!==2||
      view.getUint32(8,true)!==buffer.byteLength||view.getUint32(16,true)!==0x4e4f534a)
      throw new Error('Expected GLB v2 with a JSON chunk');
    const length=view.getUint32(12,true);
    if(length>buffer.byteLength-20) throw new Error('Invalid JSON chunk');
    const json=JSON.parse(new TextDecoder().decode(new Uint8Array(buffer,20,length)));
    function check(node:unknown):void {
      if(!node||typeof node!=='object') return;
      for(const [key,value] of Object.entries(node)){
        if(key==='uri') throw new Error('Only self-contained GLBs with embedded buffers/images are supported');
        check(value);
      }
    }
    check(json);
  }

  function disposeObject(object:THREE.Object3D):void {
    const geometries=new Set<THREE.BufferGeometry>();
    const materials=new Set<THREE.Material>();
    const textures=new Set<THREE.Texture>();
    object.traverse(node=>{
      if(!(node instanceof THREE.Mesh)) return;
      geometries.add(node.geometry);
      for(const material of Array.isArray(node.material)?node.material:[node.material]){
        materials.add(material);
        for(const value of Object.values(material)) if(value instanceof THREE.Texture) textures.add(value);
      }
    });
    textures.forEach(t=>t.dispose());materials.forEach(m=>m.dispose());geometries.forEach(g=>g.dispose());
  }

  async function ingest(file:File,point?:THREE.Vector3):Promise<void> {
    if(busy) return;
    busy=true;
    try{
      if(file.name.toLowerCase().endsWith('.json')){await reopenSession(file);expanded=true;return;}
      if(file.size>sessionLimit) throw new Error('Canary file limit: 32 MiB');
      if(file.name.toLowerCase().endsWith('.glb')){
        if(sources.length>=64||sources.reduce((sum,s)=>sum+s.bytes.length,0)+file.size+spriteSource.length>sessionLimit)
          throw new Error('Session payload / mesh count limit');
        const buffer=await file.arrayBuffer();validateGlb(buffer);
        const result=await new GLTFLoader().parseAsync(buffer,'');
        if(!live){disposeObject(result.scene);return;}
        if(point)result.scene.position.add(point);
        placed.add(result.scene);names=[...names,file.name];
        sources.push({name:file.name,bytes:new Uint8Array(buffer),offset:point?[point.x,point.y,point.z]:[0,0,0]});
        status='Imported local GLB; source unchanged';
      } else if(file.type==='image/png' || file.name.toLowerCase().endsWith('.png')) {
        const bitmap=await createImageBitmap(file);
        let rgba:Uint8Array;
        try {
          if(bitmap.width!==64||bitmap.height!==64)throw new Error('Expected one 64 × 64 sprite cell');
          const canvas=document.createElement('canvas');canvas.width=canvas.height=64;
          const ctx=canvas.getContext('2d');
          if(!ctx)throw new Error('Canvas 2D unavailable');
          ctx.drawImage(bitmap,0,0);rgba=new Uint8Array(ctx.getImageData(0,0,64,64).data);
        }finally{bitmap.close();}
        if(!live)return;
        spriteSource=rgba;pyramid=buildSpritePyramidV1({direction:0,lighting:'day',rgba});
        refresh();status='Derived seven levels from '+file.name;
      } else throw new Error('Drop a self-contained .glb, 64 × 64 .png, or saved preview .json');
      expanded=true;
    }catch(e){status=String(e);}finally{busy=false;}
  }

  function drop(event:DragEvent):void {
    event.preventDefault(); dropped=false;
    const file=event.dataTransfer?.files[0];if(!file)return;
    const r=host.getBoundingClientRect(),ray=new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2((event.clientX-r.left)/r.width*2-1,
      -(event.clientY-r.top)/r.height*2+1),camera);
    const point=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),new THREE.Vector3());
    void ingest(file,point??undefined);
  }

  onMount(()=>{
    live=true;
    scene.background=new THREE.Color('#202b38');
    scene.add(new THREE.HemisphereLight(0xf2f5ff,0x616450,2));
    const sun=new THREE.DirectionalLight(0xffe3be,2.4);sun.position.set(5,8,4);scene.add(sun);
    const grid=new THREE.GridHelper(20,20,0x82929e,0x465566);scene.add(grid);
    sprite.position.y=1.04;scene.add(sprite,placed);
    camera.position.set(4,3,5);
    pyramid=buildSpritePyramidV1({direction:0,lighting:'day',rgba:spriteSource});
    const observer=new ResizeObserver(resize);observer.observe(host);
    void changeBackend('webgl2');
    const tick=()=>{
      if(!live)return;
      frame++;controls?.update();
      if(renderer)try{renderer.render(scene,camera);}catch(e){status=String(e);renderer.dispose();renderer.domElement.remove();renderer=undefined;}
      raf=requestAnimationFrame(tick);
    };raf=requestAnimationFrame(tick);
    return ()=>{
      live=false;generation++;cancelAnimationFrame(raf);observer.disconnect();controls?.dispose();
      renderer?.dispose();renderer?.domElement.remove();held?.release();registry.disposeAll();
      sprite.material.dispose();sprite.geometry.dispose();disposeObject(placed);
      grid.geometry.dispose();for(const material of Array.isArray(grid.material)?grid.material:[grid.material])material.dispose();
    };
  });
</script>

<svelte:head><title>Retro asset bank · Parent Atlas</title></svelte:head>
<div class="workspace">
  <header><div><p class="eyebrow">PARENT ATLAS / SCENE ASSETS</p><h1>Retro asset bank</h1></div>
    <div class="toolbar">
      <button onclick={()=>void changeBackend('webgl2')} aria-pressed={mode==='webgl2'}>WebGL2</button>
      <button onclick={()=>void changeBackend('webgpu')} aria-pressed={mode==='webgpu'}>WebGPU / TSL</button>
      <button onclick={saveSession} disabled={busy}>Save local preview</button>
      <button onclick={()=>expanded=true}>Inspect assets</button>
    </div>
  </header>
  <div class="viewport" class:dragging={dropped} bind:this={host} role="region" aria-label="3D asset preview"
    ondragover={(e)=>{e.preventDefault();dropped=true;}} ondragleave={()=>dropped=false} ondrop={drop}></div>
  <div class="foot">
    <label>Import GLB / 64×64 PNG / preview JSON <input type="file" accept=".glb,.png,.json" disabled={busy}
       onchange={(e)=>{const f=e.currentTarget.files?.[0];if(f)void ingest(f);e.currentTarget.value='';}} /></label>
    <span role="status">{status}</span>
  </div>
  <p class="hint">Orbit and zoom. Drop meshes on the grid to preview placement. This is a local, derived-asset canary, not a case save.</p>
</div>

<Dialog.Root bind:open={expanded}>
  <Dialog.Portal>
    <Dialog.Overlay class="fixed inset-0 z-50 bg-black/50" />
    <Dialog.Content class="fixed right-0 top-0 z-50 flex h-full w-full max-w-md flex-col gap-4 overflow-y-auto border-l bg-background p-6 shadow-xl">
      <Dialog.Title class="text-xl font-semibold">Asset inspector</Dialog.Title>
      <Dialog.Description>CI4 sprite levels and renderer residency. Imported assets remain local.</Dialog.Description>
      <div class="mips">
        {#each SPRITE_SIZES_V1 as mip}
          <button aria-pressed={size===mip} onclick={()=>{size=mip;refresh();}}>{mip}px</button>
        {/each}
      </div>
      {#if pyramid}
        <dl>
          <dt>CI4 bytes (selected)</dt><dd>{pyramid.levels.find(v=>v.size===size)?.packed.byteLength}</dd>
          <dt>RGBA palette bytes</dt><dd>64</dd>
          <dt>Cache hits / misses</dt><dd>{stats.hits} / {stats.misses}</dd>
          <dt>Estimated decoded GPU bytes</dt><dd>{stats.estimatedGpuBytes}</dd>
        </dl>
      {/if}
      <h2>Imported meshes</h2>
      {#each names as name}<p>{name}</p>{:else}<p>No imported meshes.</p>{/each}
      <Dialog.Close class="mt-auto rounded border p-2">Close inspector</Dialog.Close>
    </Dialog.Content>
  </Dialog.Portal>
</Dialog.Root>

<style>
  .workspace{padding:1.25rem;max-width:1500px;margin:auto}
  header,.foot,.toolbar{display:flex;align-items:center;justify-content:space-between;gap:.75rem;flex-wrap:wrap}
  header{margin-bottom:1rem}
  .eyebrow{font-size:.72rem;letter-spacing:.12em;color:#8195a9}
  h1{font-size:1.75rem;font-weight:600}
  button{border:1px solid #8392a0;border-radius:6px;padding:.5rem .75rem}
  button[aria-pressed="true"]{background:#244d58;color:white;border-color:#244d58}
  .viewport{height:clamp(360px,62vh,720px);background:#202b38;border:2px solid #4b6577;border-radius:8px;overflow:hidden}
  .viewport.dragging{border-color:#70d4b7}
  .viewport :global(canvas){display:block;width:100%;height:100%;outline:none}
  .foot{padding:1rem 0}
  .hint{font-size:.875rem;opacity:.75}
  .mips{display:flex;gap:.35rem;flex-wrap:wrap}
  dl{display:grid;grid-template-columns:1fr auto;gap:.6rem;font-size:.9rem}
  dd{text-align:right;font-variant-numeric:tabular-nums}
</style>
