import * as THREE from 'three';
import { resolveServerUrl } from './core/config';

const canvas = document.getElementById('game') as HTMLCanvasElement;
const ui = document.getElementById('ui') as HTMLDivElement;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x1b2a4a);
const camera = new THREE.PerspectiveCamera(70, 1, 0.1, 200);
camera.position.set(4, 3, 6);
camera.lookAt(0, 0.5, 0);
scene.add(new THREE.HemisphereLight(0xbfd8ff, 0x30281c, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.5);
sun.position.set(5, 10, 4);
scene.add(sun);
const ground = new THREE.Mesh(new THREE.BoxGeometry(12, 0.2, 12), new THREE.MeshStandardMaterial({ color: 0x4a5560 }));
ground.position.y = -0.1;
scene.add(ground);
const cube = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0xffc83d }));
cube.position.y = 0.5;
scene.add(cube);

const resize = (): void => {
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
};
window.addEventListener('resize', resize);
resize();

const status = document.createElement('div');
status.className = 'status-pill';
status.dataset.testid = 'net-status';
status.textContent = 'connecting';
ui.appendChild(status);

const url = resolveServerUrl(import.meta.env.VITE_SERVER_URL as string | undefined, location.host, location.protocol);
const socket = new WebSocket(url);
socket.binaryType = 'arraybuffer';
socket.onopen = () => (status.textContent = 'connected');
socket.onclose = () => (status.textContent = 'disconnected');

let frames = 0;
const loop = (): void => {
  cube.rotation.y += 0.01;
  renderer.render(scene, camera);
  frames++;
  requestAnimationFrame(loop);
};
loop();

(window as any).__game = { get frames() { return frames; }, get status() { return status.textContent; } };
