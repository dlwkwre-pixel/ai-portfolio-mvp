// Where the offices live (far from the city, at human scale: 1 unit = 1 m) and the camera's view
// inside one. Shared by the scene (camera) and the lazily loaded office itself.
export const OFFICE_ORIGIN: [number, number, number] = [0, 0, 300];
// portrait phones: further back and higher, with a wider lens, so the whole desk fits
export const OFFICE_VIEW_TALL = { position: [0.55, 2.35, 2.45] as [number, number, number], target: [0, 0.95, -1.35] as [number, number, number] };
export const OFFICE_VIEW = { position: [1.35, 1.95, 2.15] as [number, number, number], target: [0, 1.0, -1.45] as [number, number, number] };
