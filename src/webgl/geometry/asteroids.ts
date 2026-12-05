import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/random';

/**
 * Instanced asteroid belt. The base mesh is an indexed (shared-vertex) sphere so
 * the per-vertex shape function runs once per vertex and normals stay smooth.
 */
export function createAsteroidGeometry(count: number, detail: number, seed: number) {
    const ico = new THREE.IcosahedronGeometry(1, detail);
    ico.deleteAttribute('normal');
    ico.deleteAttribute('uv');
    const base = mergeVertices(ico);
    ico.dispose();

    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setIndex(base.getIndex());
    geometry.setAttribute('position', base.getAttribute('position'));
    geometry.instanceCount = count;

    const orbit = new Float32Array(count * 4);
    const body = new Float32Array(count * 4);
    const shape = new Float32Array(count * 3);
    const rand = mulberry32(seed);

    for (let i = 0; i < count; i++) {
        const o = i * 4;
        orbit[o] = 1.75 + rand() * 1.4;
        orbit[o + 1] = (0.02 + rand() * 0.05) * (rand() < 0.5 ? -1 : 1);
        orbit[o + 2] = rand() * Math.PI * 2;
        orbit[o + 3] = (rand() - 0.5) * 0.6;

        // Many small, few medium.
        body[o] = 0.012 + Math.pow(rand(), 3.2) * 0.11;
        body[o + 1] = (rand() - 0.5) * 0.5;
        body[o + 2] = rand() * 10;
        body[o + 3] = 0.18 + rand() * 0.22;

        const s = i * 3;
        shape[s] = 0.8 + rand() * 0.6;
        shape[s + 1] = 0.6 + rand() * 0.35;
        shape[s + 2] = 0.75 + rand() * 0.4;
    }

    geometry.setAttribute('aOrbit', new THREE.InstancedBufferAttribute(orbit, 4));
    geometry.setAttribute('aBody', new THREE.InstancedBufferAttribute(body, 4));
    geometry.setAttribute('aShape', new THREE.InstancedBufferAttribute(shape, 3));

    return geometry;
}
