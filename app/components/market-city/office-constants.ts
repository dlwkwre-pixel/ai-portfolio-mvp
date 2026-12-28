// Where the offices live (far from the city, at human scale: 1 unit = 1 m) and the camera's view
// inside one. Shared by the scene (camera) and the lazily loaded office itself.
export const OFFICE_ORIGIN: [number, number, number] = [0, 0, 300];
// portrait phones: further back and higher, with a wider lens, so the whole desk fits
export const OFFICE_VIEW_TALL = { position: [1.0, 2.3, 2.5] as [number, number, number], target: [-1.15, 1.05, -1.3] as [number, number, number] };
// looking a little left of the desk, so each office's signature piece (left wall) is in frame
// where the camera "steps in": high in the back corner, looking out over the room at the city;
// it then settles down and around into OFFICE_VIEW
export const OFFICE_ENTRY = { position: [2.7, 2.88, 2.45] as [number, number, number], target: [0.9, 1.7, -2.4] as [number, number, number] };
export const OFFICE_ENTRY_TALL = { position: [2.2, 2.8, 2.45] as [number, number, number], target: [-0.2, 1.4, -2.2] as [number, number, number] };
export const OFFICE_VIEW = { position: [1.75, 1.95, 2.35] as [number, number, number], target: [-0.75, 1.08, -1.4] as [number, number, number] };
