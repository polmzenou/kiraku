import { sampleTrail, trailPointAt, walkedPath, type TrailSample } from "@/lib/expedition/trail";

// Tracé d'une arête de la carte de l'histoire : la même courbe que le rouleau de l'expédition (Catmull-Rom,
// progression pondérée par la profondeur), entre deux points et par les points de courbe posés dans l'éditeur.

export type MapPoint = { x: number; y: number; depth: number };

/** Échantillons de la courbe d'une arête ; la profondeur des points de courbe suit celle des deux bouts. */
export function edgeSamples(from: MapPoint, to: MapPoint, waypoints: readonly (readonly [number, number])[] = []): TrailSample[] {
  const n = waypoints.length + 1;
  const points: [number, number, number][] = [
    [from.x, from.y, from.depth],
    ...waypoints.map(([x, y], i): [number, number, number] => [x, y, from.depth + ((to.depth - from.depth) * (i + 1)) / n]),
    [to.x, to.y, to.depth],
  ];
  return sampleTrail(points, 16);
}

/** Chemin SVG complet de l'arête (coordonnées de l'image). */
export function edgePath(samples: readonly TrailSample[]): string {
  return walkedPath(1, samples);
}

/** Position de la lanterne sur l'arête pour une progression 0 → 1. */
export function lanternAt(samples: readonly TrailSample[], progress: number): MapPoint {
  const p = trailPointAt(progress, samples);
  return { x: p.x, y: p.y, depth: p.depth };
}
