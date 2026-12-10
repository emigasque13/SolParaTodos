import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const $ = id => document.getElementById(id);
const startEl = $('start'), ui = $('ui'), hint = $('hint'), msg = $('msg');

/* ---------- modelo ---------- */
const texLoader = new THREE.TextureLoader();
function tex(url, rx = 1, ry = 1) {
  const t = texLoader.load(url);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(rx, ry);
  t.anisotropy = 4;
  return t;
}
const mats = {
  panel:    new THREE.MeshStandardMaterial({ map: tex('assets/panel.jpg', 3.77, 3.999), metalness: 0.35, roughness: 0.3 }),
  aluminio: new THREE.MeshStandardMaterial({ map: tex('assets/aluminio.jpg'), metalness: 0.6, roughness: 0.4 }),
  concreto: new THREE.MeshStandardMaterial({ map: tex('assets/concreto.jpg'), metalness: 0, roughness: 0.95 }),
  metal:    new THREE.MeshStandardMaterial({ map: tex('assets/metal.jpg'), metalness: 0.7, roughness: 0.45 })
};
function matFor(name) {
  const n = name.toLowerCase();
  if (n.startsWith('p_foto')) return mats.panel;
  if (n.startsWith('alumin')) return mats.aluminio;
  if (n.startsWith('pilar')) return mats.concreto;
  return mats.metal; // Soporte, Tubo
}

let modelPromise;
function loadPanel() {
  // Devuelve un grupo con Z hacia arriba, centrado y de ~1 unidad de largo,
  // como lo espera el plano de la imagen en MindAR.
  modelPromise ||= new FBXLoader().loadAsync('assets/panel.fbx').then(fbx => {
    fbx.traverse(o => { if (o.isMesh) o.material = matFor(o.name); });
    const box = new THREE.Box3().setFromObject(fbx);
    const size = box.getSize(new THREE.Vector3());
    const s = 1 / Math.max(size.x, size.z);
    const center = box.getCenter(new THREE.Vector3());
    fbx.position.set(-center.x, -box.min.y, -center.z); // base en y = 0
    const inner = new THREE.Group(); inner.add(fbx); inner.scale.setScalar(s);
    const orient = new THREE.Group(); orient.add(inner); orient.rotation.x = Math.PI / 2; // Y arriba -> Z arriba
    const spin = new THREE.Group(); spin.add(orient); spin.rotation.z = Math.PI / 2;      // largo del panel a lo ancho de la imagen
    const holder = new THREE.Group(); holder.add(spin);
    return holder;
  });
  return modelPromise;
}
function addLights(scene) {
  scene.add(new THREE.HemisphereLight(0xffffff, 0x445566, 1.4));
  const d = new THREE.DirectionalLight(0xffffff, 2.2);
  d.position.set(0.4, -0.6, 1.2);
  scene.add(d);
}

/* ---------- AR con cámara ---------- */
let mindar = null, arModel = null, running = false;

async function startAR() {
  msg.textContent = '';
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    msg.textContent = 'Este navegador no permite usar la cámara. Abre la página con HTTPS o usa la vista 3D.';
    return;
  }
  $('go').disabled = true; $('go').textContent = 'Cargando…';
  try {
    const { MindARThree } = await import('./mindar/mindar-image-three.prod.js');
    mindar = new MindARThree({
      container: $('ar'),
      imageTargetSrc: './assets/target.mind',
      uiLoading: 'no', uiScanning: 'no', uiError: 'no',
      maxTrack: 1
    });
    const { renderer, scene, camera } = mindar;
    addLights(scene);
    const anchor = mindar.addAnchor(0);
    arModel = await loadPanel().then(m => m.clone(true));
    anchor.group.add(arModel);
    anchor.onTargetFound = () => { hint.textContent = 'Imagen detectada. Mueve el dispositivo para verla desde otros ángulos.'; };
    anchor.onTargetLost = () => { hint.textContent = 'Apunta la cámara al logo de Sol Para Todos.'; };
    await mindar.start();
    running = true;
    renderer.setAnimationLoop(() => renderer.render(scene, camera));
    startEl.classList.add('hidden');
    ui.classList.remove('hidden');
  } catch (e) {
    console.error(e);
    const denied = e && (e.name === 'NotAllowedError' || /permission|denied/i.test(String(e.message || e)));
    msg.textContent = denied
      ? 'No se pudo usar la cámara: permite el acceso en el navegador y vuelve a intentarlo.'
      : 'No se pudo iniciar la cámara. Prueba con otro navegador o usa la vista 3D.';
    $('go').disabled = false; $('go').textContent = 'Abrir cámara';
  }
}
$('go').addEventListener('click', startAR);

$('size').addEventListener('input', e => { if (arModel) arModel.scale.setScalar(parseFloat(e.target.value)); });
$('logoBtn').addEventListener('click', () => $('logoScreen').classList.remove('hidden'));
$('closeLogo').addEventListener('click', () => $('logoScreen').classList.add('hidden'));

/* ---------- vista 3D sin cámara ---------- */
let viewer = null;
async function open3D() {
  $('viewer').classList.remove('hidden'); $('ui3d').classList.remove('hidden');
  startEl.classList.add('hidden'); ui.classList.add('hidden');
  if (running && mindar) mindar.renderer.setAnimationLoop(null);
  if (!viewer) {
    const el = $('viewer');
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    addLights(scene);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.01, 50);
    camera.position.set(1.0, 1.3, 1.5);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true; controls.target.set(0, 0.15, 0);
    { const asp = el.clientWidth / Math.max(1, el.clientHeight); if (asp < 1) camera.position.multiplyScalar(Math.min(2.2, 1 / asp * 0.8)); }
    const m = (await loadPanel()).clone(true);
    m.rotation.x = -Math.PI / 2; // de Z arriba a Y arriba
    scene.add(m);
    // luces en marco Y arriba
    scene.traverse(o => { if (o.isDirectionalLight) o.position.set(1, 1.5, 1); });
    const resize = () => {
      const w = el.clientWidth, h = el.clientHeight;
      renderer.setSize(w, h); camera.aspect = w / h; camera.updateProjectionMatrix();
    };
    addEventListener('resize', resize); resize();
    viewer = { renderer, scene, camera, controls, resize };
  }
  viewer.resize();
  viewer.renderer.setAnimationLoop(() => { viewer.controls.update(); viewer.renderer.render(viewer.scene, viewer.camera); });
}
function close3D() {
  $('viewer').classList.add('hidden'); $('ui3d').classList.add('hidden');
  if (viewer) viewer.renderer.setAnimationLoop(null);
  if (running && mindar) {
    ui.classList.remove('hidden');
    mindar.renderer.setAnimationLoop(() => mindar.renderer.render(mindar.scene, mindar.camera));
  } else startEl.classList.remove('hidden');
}
$('go3d').addEventListener('click', open3D);
$('view3d').addEventListener('click', open3D);
$('close3d').addEventListener('click', close3D);
