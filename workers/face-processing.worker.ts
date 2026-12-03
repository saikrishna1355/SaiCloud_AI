/// <reference lib="webworker" />
import Human from '@vladmandic/human';
let human:Human|undefined;
self.onmessage=async(event:MessageEvent<{bitmap:ImageBitmap}>)=>{try{
 const probe=new OffscreenCanvas(1,1);const backend=probe.getContext('webgl2')?'webgl':'cpu';
 human??=new Human({backend,modelBasePath:'/ai-models/',cacheSensitivity:0,filter:{enabled:false},face:{enabled:true,detector:{rotation:false,maxDetected:40},mesh:{enabled:true},description:{enabled:true},iris:{enabled:false},emotion:{enabled:false},antispoof:{enabled:false},liveness:{enabled:false}},body:{enabled:false},hand:{enabled:false},object:{enabled:false},gesture:{enabled:false}});
 await human.load();const canvas=new OffscreenCanvas(event.data.bitmap.width,event.data.bitmap.height);canvas.getContext('2d')!.drawImage(event.data.bitmap,0,0);event.data.bitmap.close();const result=await human.detect(canvas as unknown as HTMLCanvasElement);self.postMessage({faces:result.face.filter(f=>f.embedding?.length).map(f=>({embedding:f.embedding,box:f.box,score:f.boxScore}))});
 }catch(e){self.postMessage({error:e instanceof Error?e.message:'Inference unavailable on this device'});}};
