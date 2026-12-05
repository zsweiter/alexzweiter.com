import * as THREE from 'three';

export const rgb = (hex: number) =>
    new THREE.Vector3(((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255);
