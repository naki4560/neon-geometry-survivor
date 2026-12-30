import * as THREE from 'three';

const WRAP = 170;
const MOTES = 260;

interface Structure {
  mesh: THREE.LineSegments;
  x: number;
  z: number;
  spin: number;
}

/** 床の下に沈む巨大ワイヤーフレームと、漂う光の粒子。無限マップなので位置を巡回させる */
export class Backdrop {
  private readonly structures: Structure[] = [];
  private readonly mat: THREE.LineBasicMaterial;
  private readonly mat2: THREE.LineBasicMaterial;
  private readonly motes: THREE.Points;
  private readonly moteMat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    const line = (): THREE.LineBasicMaterial =>
      new THREE.LineBasicMaterial({ blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false });
    this.mat = line();
    this.mat2 = line();
    const shapes: THREE.BufferGeometry[] = [
      new THREE.IcosahedronGeometry(1, 1), new THREE.DodecahedronGeometry(1, 0), new THREE.OctahedronGeometry(1, 1),
      new THREE.TorusGeometry(1, 0.32, 8, 20), new THREE.IcosahedronGeometry(1, 0),
    ];
    const edges = shapes.map((g) => new THREE.EdgesGeometry(g, 1));
    for (let i = 0; i < 11; i++) {
      const mesh = new THREE.LineSegments(edges[i % edges.length], i % 3 === 0 ? this.mat2 : this.mat);
      const size = 9 + ((i * 7) % 5) * 3.4;
      mesh.scale.setScalar(size);
      mesh.position.y = -size - 10 - ((i * 5) % 7) * 5;
      mesh.rotation.set(i, i * 2.1, 0);
      mesh.renderOrder = 0;
      scene.add(mesh);
      // 黄金角で散らして偏りを防ぐ
      const a = i * 2.39996;
      const r = 14 + Math.sqrt(i / 11) * 78;
      this.structures.push({ mesh, x: Math.cos(a) * r, z: Math.sin(a) * r, spin: 0.03 + (i % 4) * 0.014 });
    }

    const pos = new Float32Array(MOTES * 3);
    for (let i = 0; i < MOTES; i++) {
      pos[i * 3] = Math.random() * 60;
      pos[i * 3 + 1] = 0.6 + Math.random() * 11;
      pos[i * 3 + 2] = Math.random() * 60;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.moteMat = new THREE.ShaderMaterial({
      uniforms: { uCenter: { value: new THREE.Vector2() }, uTime: { value: 0 }, uColor: { value: new THREE.Color() }, uSize: { value: 1 } },
      vertexShader: /* glsl */ `
        uniform vec2 uCenter; uniform float uTime; uniform float uSize;
        varying float vA;
        void main() {
          vec3 p = position;
          float seed = fract(position.x * 7.13 + position.z * 3.71);
          p.xz += vec2(sin(uTime * 0.21 + seed * 40.0), cos(uTime * 0.17 + seed * 60.0)) * 2.5;
          p.y += sin(uTime * 0.6 + seed * 50.0) * 0.8;
          p.xz = mod(p.xz - uCenter + 30.0, 60.0) - 30.0;
          vec2 e = abs(p.xz) / 30.0;
          vA = (0.35 + 0.65 * sin(uTime * (0.7 + seed) + seed * 90.0)) * (1.0 - smoothstep(0.8, 1.0, max(e.x, e.y)));
          p.xz += uCenter;
          vec4 mv = viewMatrix * vec4(p, 1.0);
          gl_PointSize = uSize * (0.7 + seed) * 70.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor; varying float vA;
        void main() {
          vec2 q = abs(gl_PointCoord - 0.5) * 2.0;
          float d = max(0.0, 1.0 - (q.x + q.y)); // ひし形の粒
          gl_FragColor = vec4(uColor * d * max(vA, 0.0) * 0.9, 1.0);
        }`,
      blending: THREE.AdditiveBlending, transparent: true, depthWrite: false,
    });
    this.motes = new THREE.Points(geo, this.moteMat);
    this.motes.frustumCulled = false;
    this.motes.renderOrder = 4;
    scene.add(this.motes);
  }

  update(time: number, x: number, z: number, a: THREE.Color, b: THREE.Color, pixelRatio: number): void {
    this.mat.color.copy(a).multiplyScalar(0.2);
    this.mat2.color.copy(b).multiplyScalar(0.28);
    for (const s of this.structures) {
      s.mesh.position.x = s.x + Math.round((x - s.x) / WRAP) * WRAP;
      s.mesh.position.z = s.z + Math.round((z - s.z) / WRAP) * WRAP;
      s.mesh.rotation.x += s.spin * 0.016;
      s.mesh.rotation.y += s.spin * 0.011;
    }
    const u = this.moteMat.uniforms;
    (u['uCenter']!.value as THREE.Vector2).set(x, z);
    u['uTime']!.value = time % 3600;
    u['uSize']!.value = pixelRatio * 1.4;
    (u['uColor']!.value as THREE.Color).copy(a).lerp(b, 0.25);
  }
}
