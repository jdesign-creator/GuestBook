const API = (window.EVENT_APP_CONFIG?.API_BASE || "").replace(/\/$/, "");
const app = document.getElementById("app");
const qs = new URLSearchParams(location.search);
const page = qs.get("page") || "guest";
let adminToken = sessionStorage.getItem("eventAdminToken") || "";
let frameImage = null, cameraStream = null, recorder = null, recordedChunks = [];
let mediaItems = [], liveIndex = 0, liveTimer = null;

function el(tag, attrs={}, html=""){const n=document.createElement(tag);Object.entries(attrs).forEach(([k,v])=>k==="class"?n.className=v:k==="text"?n.textContent=v:n.setAttribute(k,v));if(html)n.innerHTML=html;return n}
function status(msg, bad=false){let s=document.getElementById("status");if(!s){s=el("div",{id:"status",class:"status"});app.prepend(s)}s.textContent=msg;s.className="status"+(bad?" error":"")}
async function api(path, opts={}){const headers={...(opts.headers||{})};if(adminToken)headers.Authorization="Bearer "+adminToken;const r=await fetch(API+path,{...opts,headers});if(!r.ok){let m="Request failed ("+r.status+")";try{m=(await r.json()).error||m}catch{}throw Error(m)}return r.headers.get("content-type")?.includes("application/json")?r.json():r}
function pageShell(title, desc){app.innerHTML=`<section class="panel"><p class="gold small">EVENT PHOTO CLOUD</p><h1>${title}</h1><p class="muted">${desc}</p><div id="status" class="status hidden"></div></section>`}
function showStatus(msg,bad=false){const s=document.getElementById("status");if(s){s.textContent=msg;s.className="status"+(bad?" error":"");s.classList.remove("hidden")}}

async function getConfig(){return api("/api/config")}
async function startUpload(file, kind, framed=false, onProgress=null, adminUpload=false){
  const init=await api("/api/uploads/init",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:file.name||`${kind}-${Date.now()}`,mimeType:file.type||"application/octet-stream",size:file.size,kind,framed,adminUpload})});
  const chunkSize=8*1024*1024;let offset=0;
  while(offset<file.size){const end=Math.min(offset+chunkSize,file.size), chunk=file.slice(offset,end);
    const r=await fetch(API+"/api/uploads/"+init.uploadId+"/chunk",{method:"PUT",headers:{"Content-Type":"application/octet-stream","Content-Range":`bytes ${offset}-${end-1}/${file.size}`,...(adminToken?{Authorization:"Bearer "+adminToken}:{})},body:chunk});
    if(!r.ok){let m="Upload chunk failed";try{m=(await r.json()).error||m}catch{}throw Error(m)}
    offset=end;const p=Math.round(offset/file.size*100);if(onProgress)onProgress(p);else showStatus(`Uploading ${kind}: ${p}%`);
  }
  await api("/api/uploads/"+init.uploadId+"/complete",{method:"POST"});
}
function blobFile(blob,name,type){return new File([blob],name,{type:type||blob.type})}

async function guestPage(){
  pageShell("Share the moments.","Capture a photo or video directly with your camera. No gallery uploads are available.");
  const cfg=await getConfig();
  const p=el("section",{class:"panel guest-panel"});
  p.innerHTML=`
    <div id="guestHome" class="guest-home">
      <h2>Capture a memory</h2>
      <p class="muted">Choose how you would like to share your moment. <br> 点击以下按钮选择你想分享画面的方式。</p>
      <div class="mode-choices">
        <button id="choosePhoto" class="mode-button"><span class="mode-icon">◎</span><strong>Take Photo 拍照片</strong><small>Capture a framed photo</small></button>
        <button id="chooseVideo" class="mode-button"><span class="mode-icon">▣</span><strong>Take Video 录视频</strong><small>Record a short video</small></button>
      </div>
    </div>

    <div id="captureMode" class="capture-mode hidden">
      <div class="capture-heading">
        <div><p class="gold small">GUEST CAMERA</p><h2 id="modeTitle">Take Photo</h2></div>
        <button id="backHome" class="secondary">Back</button>
      </div>

      <div id="framePicker" class="frame-picker hidden">
        <button id="framePrev" class="icon-button secondary" aria-label="Previous frame">‹</button>
        <div class="frame-choice"><span id="frameChoiceName">Event Frame</span><small>Swipe left or right to change</small></div>
        <button id="frameNext" class="icon-button secondary" aria-label="Next frame">›</button>
      </div>

      <div id="cameraStage" class="camera-stage">
        <video id="guestCamera" autoplay playsinline muted></video>
        <img id="cameraFrame" class="camera-frame hidden" alt="Selected photo frame">
        <div id="recordTimer" class="record-timer hidden">00:00</div>
      </div>

      <div id="cameraActions" class="camera-actions">
        
<button id="switchCamera" class="camera-control-button switch-camera-button" aria-label="Switch camera" title="Switch camera">
  <svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M16 22h7l4-7h11l4 7h6a5 5 0 0 1 5 5v15a5 5 0 0 1-5 5H16a5 5 0 0 1-5-5V27a5 5 0 0 1 5-5Z"/>
    <circle cx="33" cy="34" r="9"/>
    <path d="M8 25a25 25 0 0 1 12-16"/>
    <path d="M10 9h10v10"/>
    <path d="M56 39a25 25 0 0 1-12 16"/>
    <path d="M54 55H44V45"/>
  </svg>
</button>

<button id="photoShutter" class="camera-control-button shutter-button" aria-label="Take photo">
  <svg viewBox="0 0 64 64" aria-hidden="true">
    <path d="M9 23 Q9 17 16 17 H25 L29 9 Q31 6 35 6 H43 Q47 6 49 10 L53 17 H57 Q63 17 63 23 V51 Q63 57 57 57 H16 Q9 57 9 51 Z"/>
    <circle cx="36" cy="36" r="13"/>
    <circle cx="36" cy="36" r="9"/>
    <circle cx="53" cy="25" r="2"/>
  </svg>
</button>


        <button id="videoRecord" class="record-button hidden" aria-label="Start recording"><span></span></button>
      </div>

      <div id="photoReview" class="review-area hidden">
        <img id="photoResult" class="capture-result" alt="Your captured photo">
        <div class="review-actions"><button id="retakePhoto" class="secondary">Retake 重拍</button><button id="uploadPhoto">Upload Photo 上传照片</button></div>
      </div>

      <div id="videoReview" class="review-area hidden">
        <video id="videoResult" class="capture-result" playsinline autoplay muted loop></video>
        <p id="videoDetails" class="muted small"></p>
        <div id="videoProgressWrap" class="upload-progress hidden"><div class="progress"><i id="videoProgressBar"></i></div><p id="videoProgressText" class="small">Preparing upload…</p></div>
        <div class="review-actions"><button id="retakeVideo" class="secondary">Retake 重拍</button><button id="uploadVideo">Upload Video 上传视频</button></div>
      </div>
      <p id="captureHint" class="muted small capture-hint"></p>
    </div>`;
  app.append(p);

  const $=s=>p.querySelector(s);
  const home=$("#guestHome"), mode=$("#captureMode"), camera=$("#guestCamera"), cameraStage=$("#cameraStage");
  const cameraFrame=$("#cameraFrame"), framePicker=$("#framePicker"), photoReview=$("#photoReview"), videoReview=$("#videoReview");
  let facing="environment", currentMode="", photoBlob=null, videoBlob=null, photoUrl="", videoUrl="", frameUrl="";
  let selectedFrame=cfg.frameUrl?0:1, recorderInstance=null, chunks=[], recordingStarted=0, timerHandle=null, uploading=false;
  let videoMirrorCanvas = null;
  let videoRenderFrameId = null;
  let videoRecordingStream = null;
  const frameOptions=cfg.frameUrl?[{name:"Event Frame",url:API+cfg.frameUrl},{name:"No Frame",url:null}]:[{name:"No Frame",url:null}];
  let frameImage=null;

  if(cfg.frameUrl){
    frameImage=new Image();
    frameImage.crossOrigin="anonymous";
    frameImage.src=API+cfg.frameUrl;
    cameraFrame.src=API+cfg.frameUrl;
    frameImage.onload=()=>{if(currentMode==="photo"&&!cameraStage.classList.contains("hidden"))cameraFrame.classList.toggle("hidden",!frameOptions[selectedFrame]?.url)};
  }

  function stopCamera(){
    if(cameraStream){cameraStream.getTracks().forEach(track=>track.stop());cameraStream=null;}
    camera.srcObject=null;
  }

  
let previousScrollY = 0;

function setCameraFullscreen(active) {
    if (active) {
        if (!document.body.classList.contains("camera-active")) {
            previousScrollY = window.scrollY;
            document.body.style.top = `-${previousScrollY}px`;
        }

        document.body.classList.add("camera-active");
        mode.classList.add("camera-fullscreen");
    } else {
        document.body.classList.remove("camera-active");
        mode.classList.remove("camera-fullscreen");

        document.body.style.top = "";
        window.scrollTo(0, previousScrollY);
    }
}

  function stopTimer(){if(timerHandle){clearInterval(timerHandle);timerHandle=null;}}
  function clearPreviewUrls(){
    if(photoUrl){URL.revokeObjectURL(photoUrl);photoUrl="";}
    if(videoUrl){URL.revokeObjectURL(videoUrl);videoUrl="";}
  }
  
  function resetCapture(){
    setCameraFullscreen(false);
    stopMirroredRecordingStream();
    stopTimer();
    if(recorderInstance && recorderInstance.state!=="inactive"){try{recorderInstance.onstop=null;recorderInstance.stop()}catch{}}
    stopCamera();
    const oldPlayer=$("#videoResult");if(oldPlayer){oldPlayer.pause();oldPlayer.removeAttribute("src");oldPlayer.load();}
    clearPreviewUrls();photoBlob=null;videoBlob=null;chunks=[];recorderInstance=null;uploading=false;
    photoReview.classList.add("hidden");videoReview.classList.add("hidden");cameraStage.classList.remove("hidden");$("#cameraActions").classList.remove("hidden");
    $("#videoProgressWrap").classList.add("hidden");$("#videoProgressBar").style.width="0%";
    $("#uploadPhoto").disabled=false;$("#uploadVideo").disabled=false;
    cameraFrame.classList.toggle("hidden",currentMode!=="photo"||!frameOptions[selectedFrame]?.url);
    $("#recordTimer").classList.add("hidden");
  }
  
  async function openCamera(withAudio){
    stopCamera();
    if(!navigator.mediaDevices?.getUserMedia)throw Error("Camera access is not supported in this browser. Please use a recent version of Chrome or Safari.");
    cameraStream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:facing},width:{ideal:1920},height:{ideal:1080}},audio:!!withAudio});
    camera.srcObject=cameraStream;
    await new Promise((resolve,reject)=>{if(camera.readyState>=1)return resolve();camera.onloadedmetadata=resolve;camera.onerror=()=>reject(Error("Unable to start camera preview."));});
    await camera.play();
    setCameraFullscreen(true);
    camera.classList.toggle("mirrored", facing === "user");
  }
  function setFrame(index){
    selectedFrame=(index+frameOptions.length)%frameOptions.length;
    $("#frameChoiceName").textContent=frameOptions[selectedFrame].name;
    cameraFrame.classList.toggle("hidden",!frameOptions[selectedFrame].url);
  }
  function changeFrame(direction){if(frameOptions.length>1)setFrame(selectedFrame+direction);}
  $("#framePrev").onclick=()=>changeFrame(-1);
  $("#frameNext").onclick=()=>changeFrame(1);
  let swipeX=0;
  framePicker.addEventListener("pointerdown",e=>{swipeX=e.clientX});
  framePicker.addEventListener("pointerup",e=>{const dx=e.clientX-swipeX;if(Math.abs(dx)>45)changeFrame(dx<0?1:-1)});

  async function enterMode(which){
    currentMode=which;resetCapture();home.classList.add("hidden");mode.classList.remove("hidden");
    $("#modeTitle").textContent=which==="photo"?"Take Photo":"Take Video";
    framePicker.classList.toggle("hidden",which!=="photo");
    $("#photoShutter").classList.toggle("hidden",which!=="photo");
    $("#videoRecord").classList.toggle("hidden",which!=="video");
    cameraFrame.classList.toggle("hidden",which!=="photo"||!frameOptions[selectedFrame]?.url);
    $("#captureHint").textContent=which==="photo"?"Choose a frame, then tap the camera button to capture your photo.":"Tap the square to start recording. Tap the red button to stop.";
    if(which==="photo")setFrame(selectedFrame);
    try{await openCamera(which==="video");$("#cameraActions").classList.remove("hidden");}
    catch(e){showStatus(e.message,true);mode.classList.add("hidden");home.classList.remove("hidden");}
  }
  $("#choosePhoto").onclick=()=>enterMode("photo");
  $("#chooseVideo").onclick=()=>enterMode("video");
  $("#backHome").onclick=()=>{resetCapture();mode.classList.add("hidden");home.classList.remove("hidden");currentMode="";};
  $("#switchCamera").onclick=async()=>{facing=facing==="environment"?"user":"environment";try{await openCamera(currentMode==="video")}catch(e){showStatus(e.message,true)}};

  $("#photoShutter").onclick=async()=>{
    if(!cameraStream||!camera.videoWidth)return showStatus("Please wait for the camera to start.",true);
    const shot=document.createElement("canvas");shot.width=camera.videoWidth;shot.height=camera.videoHeight;
    
    const ctx = shot.getContext("2d");
    
    // Mirror the captured image only when using the front camera
    if (facing === "user") {
        ctx.translate(shot.width, 0);
        ctx.scale(-1, 1);
    }
    
    ctx.drawImage(camera, 0, 0, shot.width, shot.height);
    
    // Keep the photo frame in its normal orientation
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    
    if (frameOptions[selectedFrame]?.url &&
        frameImage?.complete &&
        frameImage.naturalWidth) {
        ctx.drawImage(frameImage, 0, 0, shot.width, shot.height);
    }

    photoBlob=await new Promise(resolve=>shot.toBlob(resolve,"image/jpeg",.94));
    if(!photoBlob)return showStatus("Unable to capture this photo. Please try again.",true);
    photoUrl=URL.createObjectURL(photoBlob);$("#photoResult").src=photoUrl;
    stopCamera();
    setCameraFullscreen(false);
    cameraStage.classList.add("hidden");
    $("#cameraActions").classList.add("hidden");
    photoReview.classList.remove("hidden");
    $("#captureHint").textContent="Review your photo. You can retake it or upload it to the event gallery.";
  };
  $("#retakePhoto").onclick=async()=>{resetCapture();try{await openCamera(false)}catch(e){showStatus(e.message,true)}};
  $("#uploadPhoto").onclick=async()=>{
    if(!photoBlob||uploading)return;uploading=true;$("#uploadPhoto").disabled=true;$("#retakePhoto").disabled=true;
    try{await startUpload(blobFile(photoBlob,`event-photo-${Date.now()}.jpg`,"image/jpeg"),"photo",false,pct=>{$("#captureHint").textContent=`Uploading photo: ${pct}%`;});
      resetCapture();mode.classList.add("hidden");home.classList.remove("hidden");currentMode="";showStatus("Photo uploaded. Thank you!");
    }catch(e){uploading=false;$("#uploadPhoto").disabled=false;$("#retakePhoto").disabled=false;showStatus(e.message,true)}
  };

  function formatTime(ms){const sec=Math.floor(ms/1000);return String(Math.floor(sec/60)).padStart(2,"0")+":"+String(sec%60).padStart(2,"0")}
  
function createMirroredRecordingStream() {
    const canvas = document.createElement("canvas");

    canvas.width = camera.videoWidth;
    canvas.height = camera.videoHeight;

    const ctx = canvas.getContext("2d");

    videoMirrorCanvas = canvas;

    function drawVideoFrame() {
        if (!camera.videoWidth || !camera.videoHeight) {
            videoRenderFrameId = requestAnimationFrame(drawVideoFrame);
            return;
        }

        ctx.save();

        // Mirror front camera recording
        if (facing === "user") {
            ctx.translate(canvas.width, 0);
            ctx.scale(-1, 1);
        }

        ctx.drawImage(camera, 0, 0, canvas.width, canvas.height);
        ctx.restore();

        videoRenderFrameId = requestAnimationFrame(drawVideoFrame);
    }

    drawVideoFrame();

    // Capture the mirrored canvas as a video stream
    videoRecordingStream = canvas.captureStream(30);

    // Preserve microphone audio
    cameraStream.getAudioTracks().forEach(track => {
        videoRecordingStream.addTrack(track);
    });

    return videoRecordingStream;
}

function stopMirroredRecordingStream() {
    if (videoRenderFrameId !== null) {
        cancelAnimationFrame(videoRenderFrameId);
        videoRenderFrameId = null;
    }

    if (videoRecordingStream) {
        videoRecordingStream.getVideoTracks().forEach(track => track.stop());
        videoRecordingStream = null;
    }

    videoMirrorCanvas = null;
}

  function supportedRecorderType(){return ["video/webm;codecs=vp9,opus","video/webm;codecs=vp8,opus","video/webm"].find(t=>window.MediaRecorder?.isTypeSupported?.(t))||""}
  function startTimer(){recordingStarted=Date.now();const timer=$("#recordTimer");timer.textContent="00:00";timer.classList.remove("hidden");timerHandle=setInterval(()=>{timer.textContent=formatTime(Date.now()-recordingStarted)},250)}
  $("#videoRecord").onclick=()=>{
    if(!cameraStream)return showStatus("Please wait for the camera to start.",true);
    if(!recorderInstance||recorderInstance.state==="inactive"){
      try{
        chunks = [];
        const mimeType = supportedRecorderType();
        const mirroredStream = createMirroredRecordingStream();
        
        recorderInstance = new MediaRecorder(
            mirroredStream,
            mimeType ? { mimeType } : undefined
        );
        recorderInstance.ondataavailable=e=>{if(e.data?.size)chunks.push(e.data)};
        recorderInstance.onerror=()=>showStatus("Recording failed. Please try again.",true);
        recorderInstance.onstop=()=>{
          stopMirroredRecordingStream();
          stopTimer();videoBlob=new Blob(chunks,{type:recorderInstance.mimeType||"video/webm"});
          if(videoBlob.size>500*1024*1024){videoBlob=null;showStatus("This video exceeds 500 MB. Please record a shorter video.",true);return;}
          videoUrl=URL.createObjectURL(videoBlob);const player=$("#videoResult");player.src=videoUrl;player.currentTime=0;player.play().catch(()=>{});
          $("#videoDetails").textContent=`Video ready · ${(videoBlob.size/1024/1024).toFixed(1)} MB`;
          stopCamera();
          setCameraFullscreen(false);
          cameraStage.classList.add("hidden");
          $("#cameraActions").classList.add("hidden");
          videoReview.classList.remove("hidden");
          $("#captureHint").textContent="Your video is previewing on loop. Retake it or upload it to the event gallery.";
        };
        
        recorderInstance.start(1000);$("#videoRecord").classList.add("is-recording");$("#videoRecord").setAttribute("aria-label","Stop recording");startTimer();
      }catch(e){showStatus("Unable to start video recording: "+e.message,true)}
    }else if(recorderInstance.state==="recording"){
      recorderInstance.stop();$("#videoRecord").classList.remove("is-recording");$("#videoRecord").setAttribute("aria-label","Start recording");
    }
  };
  $("#retakeVideo").onclick=async()=>{const player=$("#videoResult");player.pause();player.removeAttribute("src");player.load();resetCapture();try{await openCamera(true)}catch(e){showStatus(e.message,true)}};
  $("#uploadVideo").onclick=async()=>{
    if(!videoBlob||uploading)return;uploading=true;
    const player=$("#videoResult");player.pause();
    $("#retakeVideo").disabled=true;$("#uploadVideo").disabled=true;$("#videoProgressWrap").classList.remove("hidden");
    try{
      await startUpload(blobFile(videoBlob,`event-video-${Date.now()}.webm`,videoBlob.type),"video",false,pct=>{$("#videoProgressBar").style.width=pct+"%";$("#videoProgressText").textContent=`Uploading video… ${pct}%`;});
      $("#videoProgressText").textContent="Upload complete!";resetCapture();mode.classList.add("hidden");home.classList.remove("hidden");currentMode="";showStatus("Video uploaded. Thank you!");
    }catch(e){uploading=false;$("#retakeVideo").disabled=false;$("#uploadVideo").disabled=false;showStatus(e.message,true)}
  };

  const comments=el("section",{class:"panel"});
  comments.innerHTML=`<h2>Leave a message</h2><input id="nickname" maxlength="40" placeholder="Your name (optional)"><textarea id="commentText" maxlength="300" placeholder="Write a message for the couple…"></textarea><button id="sendComment">Post comment</button>`;app.append(comments);
  comments.querySelector("#sendComment").onclick=async()=>{const message=comments.querySelector("#commentText").value.trim();if(!message)return;try{await api("/api/comments",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({name:comments.querySelector("#nickname").value.trim(),message})});comments.querySelector("#commentText").value="";showStatus("Comment posted.")}catch(e){showStatus(e.message,true)}};
}
async function adminPage(){
  pageShell("Event administration","Configure your event, upload the custom PNG frame and moderate guest comments.");
  const box=el("section",{class:"panel"});app.append(box);
  if(!adminToken){box.innerHTML=`<h2>Admin login</h2><label>Admin password</label><input id="pw" type="password" placeholder="Admin password"><button id="login">Sign in</button>`;box.querySelector("#login").onclick=async()=>{try{const x=await api("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({password:box.querySelector("#pw").value})});adminToken=x.token;sessionStorage.setItem("eventAdminToken",adminToken);adminPage()}catch(e){showStatus(e.message,true)}};return}
  box.innerHTML=`<h2>Event settings</h2><p class="muted">The event upload window is configured securely on the server using EVENT_START and EVENT_END.</p>
    <label>Custom PNG photo frame</label><input id="frameFile" type="file" accept="image/png"><button id="uploadFrame">Upload PNG frame</button>
    <h2>Admin photo upload</h2><p class="muted">Upload a photo from your computer directly to the Live Show gallery. It will be visible on the slideshow by default.</p><label>Choose photo</label><input id="adminPhotoFile" type="file" accept="image/*"><button id="uploadAdminPhoto">Upload photo to Live Show</button>
    <div class="actions"><a href="?page=live" target="_blank">Open live slideshow</a><button id="refresh" class="secondary">Refresh comments</button><button id="logout" class="secondary">Log out</button></div><h2>Live Show Photo Gallery</h2><p class="muted">Choose which uploaded photos and videos appear on the projector. Featured media is prioritized.</p><div class="actions"><button id="refreshMedia" class="secondary">Refresh gallery</button></div><div id="mediaGallery" class="gallery-grid"></div><h2>Comments moderation</h2><div id="moderation"></div>`;
  box.querySelector("#logout").onclick=()=>{adminToken="";sessionStorage.removeItem("eventAdminToken");adminPage()};
  box.querySelector("#uploadFrame").onclick=async()=>{const f=box.querySelector("#frameFile").files[0];if(!f)return showStatus("Choose a PNG file.",true);if(f.type!=="image/png")return showStatus("Only PNG frames are accepted.",true);try{await startUpload(f,"frame");await api("/api/admin/frame",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({filename:f.name})});showStatus("Frame uploaded and activated.")}catch(e){showStatus(e.message,true)}};
  box.querySelector("#uploadAdminPhoto").onclick=async()=>{const f=box.querySelector("#adminPhotoFile").files[0];if(!f)return showStatus("Choose a photo to upload.",true);if(!f.type.startsWith("image/"))return showStatus("Choose an image file.",true);if(f.size>25*1024*1024)return showStatus("Photo must be 25 MB or smaller.",true);const button=box.querySelector("#uploadAdminPhoto");button.disabled=true;try{await startUpload(f,"photo",false,null,true);showStatus("Photo uploaded and added to Live Show.");box.querySelector("#adminPhotoFile").value="";await loadMediaGallery()}catch(e){showStatus(e.message,true)}finally{button.disabled=false}};
  async function loadComments(){try{const data=await api("/api/admin/comments");const list=box.querySelector("#moderation");list.innerHTML="";data.comments.forEach(c=>{const d=el("div",{class:"tile"});d.style.padding="12px";d.innerHTML=`<strong></strong><p></p><div class="actions"><button class="danger">Delete</button></div>`;d.querySelector("strong").textContent=c.name||"Guest";d.querySelector("p").textContent=c.message;d.querySelector("button").onclick=async()=>{await api("/api/admin/comments/"+c.id,{method:"DELETE"});loadComments()};list.append(d)})}catch(e){showStatus(e.message,true)}}
  async function loadMediaGallery(){
    const gallery=box.querySelector("#mediaGallery");gallery.innerHTML="<p class=\"muted\">Loading uploads…</p>";
    try{
      const data=await api("/api/admin/gallery");gallery.innerHTML="";
      if(!data.media?.length){gallery.innerHTML="<p class=\"muted\">No guest uploads yet.</p>";return}
      for(const item of data.media){
        const card=el("div",{class:"tile"});card.style.padding="12px";
        const title=el("strong",{text:item.name||item.kind});
        const meta=el("p",{class:"muted",text:(item.kind||"media")+(item.featured?" · Featured":"")+(item.visible===false?" · Hidden from Live Show":" · Visible on Live Show")});
        const preview=el("div",{class:"media-admin-preview"});
        if((item.mimeType||"").startsWith("image/")){
          const img=el("img",{alt:"Uploaded guest photo"});preview.append(img);
          try{const response=await api("/api/media/"+item.id);const url=URL.createObjectURL(await response.blob());img.src=url;img.onload=()=>URL.revokeObjectURL(url)}catch{}
        }else{
          preview.textContent="VIDEO";
        }
        const actions=el("div",{class:"actions"});
        const toggle=el("button",{class:item.visible===false?"":"secondary",text:item.visible===false?"Show on Live Show":"Hide from Live Show"});
        const feature=el("button",{class:"secondary",text:item.featured?"Unfeature":"Feature"});
        toggle.onclick=async()=>{try{await api("/api/admin/media/"+item.id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({visible:item.visible===false})});showStatus(item.visible===false?"Added to Live Show.":"Hidden from Live Show.");loadMediaGallery()}catch(e){showStatus(e.message,true)}};
        feature.onclick=async()=>{try{await api("/api/admin/media/"+item.id,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({featured:!item.featured})});showStatus(item.featured?"Feature removed.":"Media featured.");loadMediaGallery()}catch(e){showStatus(e.message,true)}};
        actions.append(toggle,feature);card.append(preview,title,meta,actions);gallery.append(card);
      }
    }catch(e){gallery.innerHTML="";showStatus(e.message,true)}
  }
  box.querySelector("#refresh").onclick=loadComments;box.querySelector("#refreshMedia").onclick=loadMediaGallery;loadComments();loadMediaGallery();
}


async function livePage(){
  pageShell("Live Photos Slideshow");

  // Admin login remains unchanged
  if(!adminToken){
    const login=el("section",{class:"panel"});
    login.innerHTML=`
      <h2>Admin sign-in</h2>
      <label>Admin password</label>
      <input id="livePw" type="password">
      <button id="liveLogin">Sign in and open slideshow</button>
    `;
    app.append(login);

    login.querySelector("#liveLogin").onclick=async()=>{
      try{
        const x=await api("/api/admin/login",{
          method:"POST",
          headers:{"Content-Type":"application/json"},
          body:JSON.stringify({
            password:login.querySelector("#livePw").value
          })
        });

        adminToken=x.token;
        sessionStorage.setItem("eventAdminToken",adminToken);
        livePage();
      }catch(e){
        showStatus(e.message,true);
      }
    };
    return;
  }

// Slideshow layout
app.innerHTML=`
  <section class="live-show">
    <div id="liveStage" class="live-stage"></div>

    <div class="slide-speed-controls" aria-label="Photo switching speed">
      <span>Photo speed</span>
      <button id="speed3" class="speed-button secondary" type="button">3 sec</button>
      <button id="speed5" class="speed-button active" type="button">5 sec</button>
    </div>

    <div class="comment-ticker">
      <div id="commentTrack" class="comment-track"></div>
    </div>
  </section>

  <div class="live-controls">
    <button id="full" class="fullscreen-button">
      ⛶ Full Screen
    </button>
  </div>
`;

  const stage=document.getElementById("liveStage");
  const commentTrack=document.getElementById("commentTrack");
  // Full Screen button
document.getElementById("full").onclick = async () => {
  const liveShow = document.querySelector(".live-show");

  try {
    if (!document.fullscreenElement) {
      await liveShow.requestFullscreen();
      // Force the stage to use the entire presentation viewport.
      liveShow.style.width = "100vw";
      liveShow.style.height = "100vh";
      liveShow.style.minHeight = "0";
      liveShow.style.margin = "0";
      liveShow.style.borderRadius = "0";
    } else {
      await document.exitFullscreen();
      liveShow.style.width = "";
      liveShow.style.height = "";
      liveShow.style.minHeight = "";
      liveShow.style.margin = "";
      liveShow.style.borderRadius = "";
    }
  } catch (error) {
    console.error("Fullscreen error:", error);
  }
};

document.addEventListener("fullscreenchange", () => {
  const liveShow = document.querySelector(".live-show");
  if (!liveShow) return;
  if (document.fullscreenElement === liveShow) {
    liveShow.style.width = "100vw";
    liveShow.style.height = "100vh";
    liveShow.style.minHeight = "0";
    liveShow.style.margin = "0";
    liveShow.style.borderRadius = "0";
  } else {
    liveShow.style.width = "";
    liveShow.style.height = "";
    liveShow.style.minHeight = "";
    liveShow.style.margin = "";
    liveShow.style.borderRadius = "";
  }
});

  let paused=false;
  let slideDuration=5000;
  let slideIndex=0;
  let currentObjectUrl=null;
  let advancing=false;
  let waitingTimer=null;
  let refreshTimer=null;
  let mediaItems=[];

  function releaseCurrentMedia(){
    if(waitingTimer){
      clearTimeout(waitingTimer);
      waitingTimer=null;
    }

    if(currentObjectUrl){
      URL.revokeObjectURL(currentObjectUrl);
      currentObjectUrl=null;
    }
  }

  function updateComments(comments){
    commentTrack.innerHTML="";

    if(!comments.length)return;

    // One continuous line containing all comments
    const message=comments.map(c=>
      `${c.name ? c.name+": " : ""}${c.message}`
    ).join("     ✦     ");

    // Duplicate content for seamless scrolling
    for(let i=0;i<2;i++){
      const span=document.createElement("span");
      span.className="comment-ticker-text";
      span.textContent=message+"     ✦     ";
      commentTrack.appendChild(span);
    }
  }

  async function refreshData(){
    try{
      const data=await api("/api/live");

      mediaItems=data.media||[];
      updateComments(data.comments||[]);

      if(slideIndex>=mediaItems.length){
        slideIndex=0;
      }
    }catch(e){
      console.error("Live slideshow refresh failed:",e);
    }
  }

  function schedulePhotoAdvance(){
    if(waitingTimer){clearTimeout(waitingTimer);waitingTimer=null;}
    waitingTimer=setTimeout(()=>{
      advancing=false;
      showNextMedia();
    },slideDuration);
  }

  function setPhotoSpeed(seconds){
    slideDuration=seconds*1000;
    document.getElementById("speed3").classList.toggle("active",seconds===3);
    document.getElementById("speed5").classList.toggle("active",seconds===5);
    // Restart the current photo's display duration using the newly selected speed.
    const currentPhoto=stage.querySelector("img.live-media");
    if(currentPhoto && currentPhoto.complete && currentPhoto.naturalWidth){
      schedulePhotoAdvance();
    }
  }

  document.getElementById("speed3").onclick=()=>setPhotoSpeed(3);
  document.getElementById("speed5").onclick=()=>setPhotoSpeed(5);

  async function showNextMedia(){
    if(advancing)return;
    advancing=true;

    try{
      if(!mediaItems.length){
        releaseCurrentMedia();
        stage.innerHTML="";
        slideIndex=0;
        return;
      }

      const item=mediaItems[slideIndex];

      // Move to next item; loop to the beginning
      slideIndex=(slideIndex+1)%mediaItems.length;

      releaseCurrentMedia();

      const response=await fetch(API+"/api/media/"+item.id,{
        headers:{Authorization:"Bearer "+adminToken}
      });

      if(!response.ok){
        throw Error("Unable to load media.");
      }

      const blob=await response.blob();
      currentObjectUrl=URL.createObjectURL(blob);

      let mediaElement;

      if(item.mimeType?.startsWith("video/")){
        mediaElement=document.createElement("video");
        mediaElement.autoplay=true;
        mediaElement.muted=true;
        mediaElement.playsInline=true;
        mediaElement.controls=false;
      }else{
        mediaElement=document.createElement("img");
        mediaElement.alt="Wedding guest photo";
      }

      mediaElement.className="live-media slide-in";
      mediaElement.id="liveMedia";
      mediaElement.src=currentObjectUrl;

      stage.innerHTML="";
      stage.appendChild(mediaElement);

      if(item.mimeType?.startsWith("video/")){
        mediaElement.onended=()=>{
          advancing=false;
          showNextMedia();
        };

        mediaElement.onerror=()=>{
          advancing=false;
          showNextMedia();
        };

        try{
          await mediaElement.play();
        }catch(e){
          console.error("Video playback failed:",e);
          advancing=false;
          showNextMedia();
        }

      }else{
        mediaElement.onload=()=>{
          schedulePhotoAdvance();
        };

        mediaElement.onerror=()=>{
          advancing=false;
          showNextMedia();
        };
      }

    }catch(e){
      console.error("Slideshow media error:",e);
      releaseCurrentMedia();
      waitingTimer=setTimeout(()=>{
        advancing=false;
        showNextMedia();
      },1000);
    }
  }

  // Start slideshow
  await refreshData();
  advancing=false;
  showNextMedia();

  // Refresh new uploads and comments without interrupting current media
  refreshTimer=setInterval(refreshData,7000);

  // Clean up if the page is unloaded
  window.addEventListener("beforeunload",()=>{
    clearInterval(refreshTimer);
    releaseCurrentMedia();
  });
}


(async()=>{try{if(!API||API.includes("YOUR-CLOUD"))throw Error("Set API_BASE in public/config.js to your Cloud Run URL.");if(page==="admin")await adminPage();else if(page==="live")await livePage();else await guestPage()}catch(e){app.innerHTML=`<section class="panel"><h1>Unable to load event</h1><p class="muted"></p></section>`;app.querySelector("p").textContent=e.message}})();
