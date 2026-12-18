import * as THREE from 'three';
import type { BakeFps } from '../types/rig';

const FBX_SECOND = 46186158000n;

type FbxProp =
  | { type: 'Y'; value: number }
  | { type: 'C'; value: boolean }
  | { type: 'I'; value: number }
  | { type: 'F'; value: number }
  | { type: 'D'; value: number }
  | { type: 'L'; value: bigint }
  | { type: 'S'; value: string }
  | { type: 'R'; value: Uint8Array }
  | { type: 'd'; value: number[] }
  | { type: 'f'; value: number[] }
  | { type: 'i'; value: number[] }
  | { type: 'l'; value: bigint[] };

interface FbxNode {
  name: string;
  props: FbxProp[];
  children: FbxNode[];
  forceBlock?: boolean;
}

class BinaryWriter {
  private buf: Uint8Array;
  private view: DataView;
  private pos = 0;

  constructor(initialCapacity = 1024 * 512) {
    this.buf = new Uint8Array(initialCapacity);
    this.view = new DataView(this.buf.buffer);
  }

  private ensure(extra: number) {
    if (this.pos + extra <= this.buf.length) return;
    let nextLen = this.buf.length * 2;
    while (nextLen < this.pos + extra) nextLen *= 2;
    const next = new Uint8Array(nextLen);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(this.buf.buffer);
  }

  get offset() {
    return this.pos;
  }

  writeBytes(bytes: Uint8Array) {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.pos);
    this.pos += bytes.length;
  }

  writeUint8(v: number) {
    this.ensure(1);
    this.view.setUint8(this.pos, v);
    this.pos += 1;
  }

  writeInt16(v: number) {
    this.ensure(2);
    this.view.setInt16(this.pos, v, true);
    this.pos += 2;
  }

  writeUint32(v: number) {
    this.ensure(4);
    this.view.setUint32(this.pos, v, true);
    this.pos += 4;
  }

  writeInt32(v: number) {
    this.ensure(4);
    this.view.setInt32(this.pos, v, true);
    this.pos += 4;
  }

  writeFloat32(v: number) {
    this.ensure(4);
    this.view.setFloat32(this.pos, v, true);
    this.pos += 4;
  }

  writeFloat64(v: number) {
    this.ensure(8);
    this.view.setFloat64(this.pos, v, true);
    this.pos += 8;
  }

  writeInt64(v: bigint) {
    this.ensure(8);
    this.view.setBigInt64(this.pos, v, true);
    this.pos += 8;
  }

  patchUint32(offset: number, v: number) {
    this.view.setUint32(offset, v, true);
  }

  writeZeros(count: number) {
    this.ensure(count);
    this.buf.fill(0, this.pos, this.pos + count);
    this.pos += count;
  }

  toUint8Array(): Uint8Array {
    return this.buf.slice(0, this.pos);
  }
}

const textEncoder = new TextEncoder();

function writeProp(w: BinaryWriter, p: FbxProp) {
  w.writeUint8(p.type.charCodeAt(0));
  switch (p.type) {
    case 'Y':
      w.writeInt16(p.value);
      break;
    case 'C':
      w.writeUint8(p.value ? 1 : 0);
      break;
    case 'I':
      w.writeInt32(p.value);
      break;
    case 'F':
      w.writeFloat32(p.value);
      break;
    case 'D':
      w.writeFloat64(p.value);
      break;
    case 'L':
      w.writeInt64(p.value);
      break;
    case 'S': {
      const bytes = textEncoder.encode(p.value);
      w.writeUint32(bytes.length);
      w.writeBytes(bytes);
      break;
    }
    case 'R':
      w.writeUint32(p.value.length);
      w.writeBytes(p.value);
      break;
    case 'd':
      w.writeUint32(p.value.length);
      w.writeUint32(0); // uncompressed encoding
      w.writeUint32(p.value.length * 8);
      for (let i = 0; i < p.value.length; i++) {
        w.writeFloat64(p.value[i]);
      }
      break;
    case 'f':
      w.writeUint32(p.value.length);
      w.writeUint32(0); // uncompressed encoding
      w.writeUint32(p.value.length * 4);
      for (let i = 0; i < p.value.length; i++) {
        w.writeFloat32(p.value[i]);
      }
      break;
    case 'i':
      w.writeUint32(p.value.length);
      w.writeUint32(0); // uncompressed encoding
      w.writeUint32(p.value.length * 4);
      for (let i = 0; i < p.value.length; i++) {
        w.writeInt32(p.value[i]);
      }
      break;
    case 'l':
      w.writeUint32(p.value.length);
      w.writeUint32(0); // uncompressed encoding
      w.writeUint32(p.value.length * 8);
      for (let i = 0; i < p.value.length; i++) {
        w.writeInt64(p.value[i]);
      }
      break;
  }
}

function writeNode(w: BinaryWriter, node: FbxNode) {
  const nameBytes = textEncoder.encode(node.name);
  const endOffsetPos = w.offset;
  w.writeUint32(0); // placeholder endOffset
  w.writeUint32(node.props.length);
  const propListLenPos = w.offset;
  w.writeUint32(0); // placeholder propertyListLen
  w.writeUint8(nameBytes.length);
  w.writeBytes(nameBytes);

  const propsStart = w.offset;
  for (const p of node.props) {
    writeProp(w, p);
  }
  const propsLen = w.offset - propsStart;
  w.patchUint32(propListLenPos, propsLen);

  if (node.children.length > 0 || node.forceBlock) {
    for (const child of node.children) {
      writeNode(w, child);
    }
    w.writeZeros(13); // FBX 7.4 null record terminator
  }

  w.patchUint32(endOffsetPos, w.offset);
}

function node(name: string, props: FbxProp[] = [], children: FbxNode[] = [], forceBlock = false): FbxNode {
  return { name, props, children, forceBlock };
}

function propP(name: string, type1: string, type2: string, flags: string, vals: FbxProp[]): FbxNode {
  return node('P', [
    { type: 'S', value: name },
    { type: 'S', value: type1 },
    { type: 'S', value: type2 },
    { type: 'S', value: flags },
    ...vals,
  ]);
}

function mat4ToFbxArray(m: THREE.Matrix4): number[] {
  // Three.js Matrix4.elements is already column-major 16 floats matching FBX double[16]
  return Array.from(m.elements);
}

/**
 * Exports SkinnedMeshes + Bone Skeleton + Baked 30/60 FPS AnimationClips
 * into a genuine Binary FBX 7.4 (2018/2020 compatible) file buffer.
 */
export function exportRiggedToBinaryFBX(
  skinnedMeshes: THREE.SkinnedMesh[],
  bones: THREE.Bone[],
  clips: THREE.AnimationClip[],
  bakeFps: BakeFps,
  modelName: string,
): Uint8Array {
  let nextId = 1000000n;
  const uid = () => ++nextId;

  const objectsChildren: FbxNode[] = [];
  const connections: FbxNode[] = [];
  const connectOO = (childId: bigint, parentId: bigint) => {
    connections.push(
      node('C', [
        { type: 'S', value: 'OO' },
        { type: 'L', value: childId },
        { type: 'L', value: parentId },
      ]),
    );
  };
  const connectOP = (childId: bigint, parentId: bigint, propName: string) => {
    connections.push(
      node('C', [
        { type: 'S', value: 'OP' },
        { type: 'L', value: childId },
        { type: 'L', value: parentId },
        { type: 'S', value: propName },
      ]),
    );
  };

  // 1. Merge skinned meshes into one unified FBX Geometry + Mesh Model for clean UE5/Unity skeletal import
  const mergedVertices: number[] = [];
  const mergedPolyIndices: number[] = [];
  const mergedNormals: number[] = [];
  const mergedUVs: number[] = [];
  const mergedUVIndices: number[] = [];

  // Per-bone vertex weights for FBX Cluster Deformers
  const boneClusterVerts: number[][] = bones.map(() => []);
  const boneClusterWeights: number[][] = bones.map(() => []);

  let vertexOffset = 0;
  let uvOffset = 0;
  const tmpV = new THREE.Vector3();
  const tmpN = new THREE.Vector3();

  for (const sm of skinnedMeshes) {
    const geo = sm.geometry;
    const posAttr = geo.attributes.position;
    const normAttr = geo.attributes.normal;
    const uvAttr = geo.attributes.uv;
    const skinIdxAttr = geo.attributes.skinIndex;
    const skinWAttr = geo.attributes.skinWeight;
    if (!posAttr) continue;

    for (let v = 0; v < posAttr.count; v++) {
      tmpV.fromBufferAttribute(posAttr, v);
      mergedVertices.push(tmpV.x, tmpV.y, tmpV.z);

      if (uvAttr) {
        mergedUVs.push(uvAttr.getX(v), uvAttr.getY(v));
      } else {
        mergedUVs.push(0, 0);
      }

      if (skinIdxAttr && skinWAttr) {
        for (let k = 0; k < 4; k++) {
          const bIdx = skinIdxAttr.array[v * 4 + k];
          const w = skinWAttr.array[v * 4 + k];
          if (w > 1e-5 && bIdx >= 0 && bIdx < bones.length) {
            boneClusterVerts[bIdx].push(vertexOffset + v);
            boneClusterWeights[bIdx].push(w);
          }
        }
      }
    }

    const triCount = geo.index ? Math.floor(geo.index.count / 3) : Math.floor(posAttr.count / 3);
    for (let t = 0; t < triCount; t++) {
      const i0 = geo.index ? geo.index.getX(t * 3) : t * 3;
      const i1 = geo.index ? geo.index.getX(t * 3 + 1) : t * 3 + 1;
      const i2 = geo.index ? geo.index.getX(t * 3 + 2) : t * 3 + 2;

      mergedPolyIndices.push(vertexOffset + i0, vertexOffset + i1, -(vertexOffset + i2) - 1);
      mergedUVIndices.push(uvOffset + i0, uvOffset + i1, uvOffset + i2);

      for (const vi of [i0, i1, i2]) {
        if (normAttr) {
          tmpN.fromBufferAttribute(normAttr, vi);
          mergedNormals.push(tmpN.x, tmpN.y, tmpN.z);
        } else {
          mergedNormals.push(0, 1, 0);
        }
      }
    }

    vertexOffset += posAttr.count;
    uvOffset += posAttr.count;
  }

  const geoId = uid();
  const meshModelId = uid();
  const matId = uid();

  objectsChildren.push(
    node(
      'Geometry',
      [
        { type: 'L', value: geoId },
        { type: 'S', value: `${modelName}_Geo\x00\x01Geometry` },
        { type: 'S', value: 'Mesh' },
      ],
      [
        node('Vertices', [{ type: 'd', value: mergedVertices }]),
        node('PolygonVertexIndex', [{ type: 'i', value: mergedPolyIndices }]),
        node('GeometryVersion', [{ type: 'I', value: 124 }]),
        node(
          'LayerElementNormal',
          [{ type: 'I', value: 0 }],
          [
            node('Version', [{ type: 'I', value: 102 }]),
            node('Name', [{ type: 'S', value: '' }]),
            node('MappingInformationType', [{ type: 'S', value: 'ByPolygonVertex' }]),
            node('ReferenceInformationType', [{ type: 'S', value: 'Direct' }]),
            node('Normals', [{ type: 'd', value: mergedNormals }]),
          ],
        ),
        node(
          'LayerElementUV',
          [{ type: 'I', value: 0 }],
          [
            node('Version', [{ type: 'I', value: 101 }]),
            node('Name', [{ type: 'S', value: 'UVMap' }]),
            node('MappingInformationType', [{ type: 'S', value: 'ByPolygonVertex' }]),
            node('ReferenceInformationType', [{ type: 'S', value: 'IndexToDirect' }]),
            node('UV', [{ type: 'd', value: mergedUVs }]),
            node('UVIndex', [{ type: 'i', value: mergedUVIndices }]),
          ],
        ),
        node(
          'Layer',
          [{ type: 'I', value: 0 }],
          [
            node('Version', [{ type: 'I', value: 100 }]),
            node(
              'LayerElement',
              [],
              [
                node('Type', [{ type: 'S', value: 'LayerElementNormal' }]),
                node('TypedIndex', [{ type: 'I', value: 0 }]),
              ],
            ),
            node(
              'LayerElement',
              [],
              [
                node('Type', [{ type: 'S', value: 'LayerElementUV' }]),
                node('TypedIndex', [{ type: 'I', value: 0 }]),
              ],
            ),
          ],
        ),
      ],
    ),
  );

  objectsChildren.push(
    node(
      'Model',
      [
        { type: 'L', value: meshModelId },
        { type: 'S', value: `${modelName}\x00\x01Model` },
        { type: 'S', value: 'Mesh' },
      ],
      [
        node('Version', [{ type: 'I', value: 232 }]),
        node('Properties70', [], [node('P', [{ type: 'S', value: 'DefaultAttributeIndex' }, { type: 'S', value: 'int' }, { type: 'S', value: 'Integer' }, { type: 'S', value: '' }, { type: 'I', value: 0 }])]),
        node('Shading', [{ type: 'C', value: true }]),
        node('Culling', [{ type: 'S', value: 'CullingOff' }]),
      ],
    ),
  );

  objectsChildren.push(
    node(
      'Material',
      [
        { type: 'L', value: matId },
        { type: 'S', value: `${modelName}_PBR\x00\x01Material` },
        { type: 'S', value: '' },
      ],
      [
        node('Version', [{ type: 'I', value: 102 }]),
        node('ShadingModel', [{ type: 'S', value: 'phong' }]),
        node('MultiLayer', [{ type: 'I', value: 0 }]),
        node('Properties70', [], [
          propP('DiffuseColor', 'Color', '', 'A', [
            { type: 'D', value: 0.78 },
            { type: 'D', value: 0.8 },
            { type: 'D', value: 0.84 },
          ]),
        ]),
      ],
    ),
  );

  connectOO(meshModelId, 0n);
  connectOO(geoId, meshModelId);
  connectOO(matId, meshModelId);

  // 2. Bone Hierarchy (LimbNodes + NodeAttributes)
  const boneIds = new Map<THREE.Bone, bigint>();
  const boneWorldBindMatrices = new Map<THREE.Bone, THREE.Matrix4>();

  // Reset bones to clean bind pose before computing world matrices
  const savedRot = bones.map((b) => b.quaternion.clone());
  const savedPos = bones.map((b) => b.position.clone());
  for (const b of bones) {
    b.quaternion.set(0, 0, 0, 1);
  }
  if (bones[0]) bones[0].updateMatrixWorld(true);

  for (const b of bones) {
    const bId = uid();
    const attrId = uid();
    boneIds.set(b, bId);
    boneWorldBindMatrices.set(b, b.matrixWorld.clone());

    objectsChildren.push(
      node(
        'NodeAttribute',
        [
          { type: 'L', value: attrId },
          { type: 'S', value: `${b.name}\x00\x01NodeAttribute` },
          { type: 'S', value: 'LimbNode' },
        ],
        [node('TypeFlags', [{ type: 'S', value: 'Skeleton' }])],
      ),
    );

    const eulerDeg = new THREE.Euler().setFromQuaternion(b.quaternion, 'XYZ');
    objectsChildren.push(
      node(
        'Model',
        [
          { type: 'L', value: bId },
          { type: 'S', value: `${b.name}\x00\x01Model` },
          { type: 'S', value: 'LimbNode' },
        ],
        [
          node('Version', [{ type: 'I', value: 232 }]),
          node('Properties70', [], [
            propP('Lcl Translation', 'Lcl Translation', '', 'A', [
              { type: 'D', value: b.position.x },
              { type: 'D', value: b.position.y },
              { type: 'D', value: b.position.z },
            ]),
            propP('Lcl Rotation', 'Lcl Rotation', '', 'A', [
              { type: 'D', value: THREE.MathUtils.radToDeg(eulerDeg.x) },
              { type: 'D', value: THREE.MathUtils.radToDeg(eulerDeg.y) },
              { type: 'D', value: THREE.MathUtils.radToDeg(eulerDeg.z) },
            ]),
            propP('Lcl Scaling', 'Lcl Scaling', '', 'A', [
              { type: 'D', value: 1 },
              { type: 'D', value: 1 },
              { type: 'D', value: 1 },
            ]),
          ]),
          node('Shading', [{ type: 'C', value: true }]),
          node('Culling', [{ type: 'S', value: 'CullingOff' }]),
        ],
      ),
    );

    connectOO(attrId, bId);
  }

  for (const b of bones) {
    const bId = boneIds.get(b)!;
    const parentBone = b.parent && (b.parent as THREE.Bone).isBone ? (b.parent as THREE.Bone) : null;
    const parentId = parentBone && boneIds.has(parentBone) ? boneIds.get(parentBone)! : 0n;
    connectOO(bId, parentId);
  }

  // 3. Skin Deformer + Bone Clusters
  const skinId = uid();
  objectsChildren.push(
    node(
      'Deformer',
      [
        { type: 'L', value: skinId },
        { type: 'S', value: 'SkinDeformer\x00\x01Deformer' },
        { type: 'S', value: 'Skin' },
      ],
      [
        node('Version', [{ type: 'I', value: 101 }]),
        node('Link_DeformAcuracy', [{ type: 'D', value: 50.0 }]),
      ],
    ),
  );
  connectOO(skinId, geoId);

  let activeClusterCount = 0;
  const identityArr = mat4ToFbxArray(new THREE.Matrix4());
  for (let bIdx = 0; bIdx < bones.length; bIdx++) {
    const b = bones[bIdx];
    const verts = boneClusterVerts[bIdx];
    const weights = boneClusterWeights[bIdx];
    if (verts.length === 0) continue;
    activeClusterCount++;

    const clusterId = uid();
    const bWorld = boneWorldBindMatrices.get(b)!;
    const transformLink = mat4ToFbxArray(bWorld);

    objectsChildren.push(
      node(
        'Deformer',
        [
          { type: 'L', value: clusterId },
          { type: 'S', value: `Cluster_${b.name}\x00\x01SubDeformer` },
          { type: 'S', value: 'Cluster' },
        ],
        [
          node('Version', [{ type: 'I', value: 100 }]),
          node('UserData', [{ type: 'S', value: '' }, { type: 'S', value: '' }]),
          node('Indexes', [{ type: 'i', value: verts }]),
          node('Weights', [{ type: 'd', value: weights }]),
          node('Transform', [{ type: 'd', value: identityArr }]),
          node('TransformLink', [{ type: 'd', value: transformLink }]),
        ],
      ),
    );
    connectOO(clusterId, skinId);
    connectOO(boneIds.get(b)!, clusterId);
  }

  // 4. Baked 30/60 FPS Animation Stacks
  const boneByName = new Map(bones.map((b) => [b.name, b]));
  const takeChildren: FbxNode[] = [node('Current', [{ type: 'S', value: clips[0]?.name || '' }])];
  let animStackCount = 0;
  let animLayerCount = 0;
  let animCurveNodeCount = 0;
  let animCurveCount = 0;

  for (const clip of clips) {
    animStackCount++;
    animLayerCount++;
    const stackId = uid();
    const layerId = uid();
    const durTicks = BigInt(Math.round(clip.duration * Number(FBX_SECOND)));

    takeChildren.push(
      node('Take', [{ type: 'S', value: clip.name }], [
        node('FileName', [{ type: 'S', value: `${clip.name}.tak` }]),
        node('LocalTime', [{ type: 'L', value: 0n }, { type: 'L', value: durTicks }]),
        node('ReferenceTime', [{ type: 'L', value: 0n }, { type: 'L', value: durTicks }]),
      ]),
    );

    objectsChildren.push(
      node(
        'AnimationStack',
        [
          { type: 'L', value: stackId },
          { type: 'S', value: `${clip.name}\x00\x01AnimStack` },
          { type: 'S', value: '' },
        ],
        [
          node('Properties70', [], [
            propP('LocalStop', 'KTime', 'Time', '', [{ type: 'L', value: durTicks }]),
            propP('ReferenceStop', 'KTime', 'Time', '', [{ type: 'L', value: durTicks }]),
          ]),
        ],
      ),
    );

    objectsChildren.push(
      node(
        'AnimationLayer',
        [
          { type: 'L', value: layerId },
          { type: 'S', value: `BaseLayer_${clip.name}\x00\x01AnimLayer` },
          { type: 'S', value: '' },
        ],
        [],
        true,
      ),
    );
    connectOO(layerId, stackId);

    for (const track of clip.tracks) {
      const dotIdx = track.name.indexOf('.');
      const boneName = dotIdx >= 0 ? track.name.slice(0, dotIdx) : track.name;
      const prop = dotIdx >= 0 ? track.name.slice(dotIdx + 1) : '';
      const targetBone = boneByName.get(boneName);
      if (!targetBone) continue;
      const targetBoneId = boneIds.get(targetBone)!;

      const timesTicks = Array.from(track.times).map((t) =>
        BigInt(Math.round(t * Number(FBX_SECOND))),
      );

      if (prop === 'quaternion') {
        const cnId = uid();
        animCurveNodeCount++;
        objectsChildren.push(
          node(
            'AnimationCurveNode',
            [
              { type: 'L', value: cnId },
              { type: 'S', value: 'R\x00\x01AnimCurveNode' },
              { type: 'S', value: '' },
            ],
            [
              node('Properties70', [], [
                propP('d|X', 'Number', '', 'A', [{ type: 'D', value: 0 }]),
                propP('d|Y', 'Number', '', 'A', [{ type: 'D', value: 0 }]),
                propP('d|Z', 'Number', '', 'A', [{ type: 'D', value: 0 }]),
              ]),
            ],
          ),
        );
        connectOO(cnId, layerId);
        connectOP(cnId, targetBoneId, 'Lcl Rotation');

        const rx: number[] = [];
        const ry: number[] = [];
        const rz: number[] = [];
        const q = new THREE.Quaternion();
        const e = new THREE.Euler();
        for (let i = 0; i < track.times.length; i++) {
          q.set(
            track.values[i * 4],
            track.values[i * 4 + 1],
            track.values[i * 4 + 2],
            track.values[i * 4 + 3],
          );
          e.setFromQuaternion(q, 'XYZ');
          rx.push(THREE.MathUtils.radToDeg(e.x));
          ry.push(THREE.MathUtils.radToDeg(e.y));
          rz.push(THREE.MathUtils.radToDeg(e.z));
        }

        for (const [axis, vals] of [
          ['d|X', rx],
          ['d|Y', ry],
          ['d|Z', rz],
        ] as const) {
          const curveId = uid();
          animCurveCount++;
          objectsChildren.push(
            node(
              'AnimationCurve',
              [
                { type: 'L', value: curveId },
                { type: 'S', value: '\x00\x01AnimCurve' },
                { type: 'S', value: '' },
              ],
              [
                node('Default', [{ type: 'D', value: 0 }]),
                node('KeyVer', [{ type: 'I', value: 4008 }]),
                node('KeyTime', [{ type: 'l', value: timesTicks }]),
                node('KeyValueFloat', [{ type: 'f', value: vals }]),
                node('KeyAttrFlags', [{ type: 'i', value: [24836] }]),
                node('KeyAttrDataFloat', [{ type: 'f', value: [0, 0, 0, 0] }]),
                node('KeyAttrRefCount', [{ type: 'i', value: [vals.length] }]),
              ],
            ),
          );
          connectOP(curveId, cnId, axis);
        }
      } else if (prop === 'position') {
        const cnId = uid();
        animCurveNodeCount++;
        objectsChildren.push(
          node(
            'AnimationCurveNode',
            [
              { type: 'L', value: cnId },
              { type: 'S', value: 'T\x00\x01AnimCurveNode' },
              { type: 'S', value: '' },
            ],
            [
              node('Properties70', [], [
                propP('d|X', 'Number', '', 'A', [{ type: 'D', value: targetBone.position.x }]),
                propP('d|Y', 'Number', '', 'A', [{ type: 'D', value: targetBone.position.y }]),
                propP('d|Z', 'Number', '', 'A', [{ type: 'D', value: targetBone.position.z }]),
              ]),
            ],
          ),
        );
        connectOO(cnId, layerId);
        connectOP(cnId, targetBoneId, 'Lcl Translation');

        const tx: number[] = [];
        const ty: number[] = [];
        const tz: number[] = [];
        for (let i = 0; i < track.times.length; i++) {
          tx.push(track.values[i * 3]);
          ty.push(track.values[i * 3 + 1]);
          tz.push(track.values[i * 3 + 2]);
        }

        for (const [axis, vals] of [
          ['d|X', tx],
          ['d|Y', ty],
          ['d|Z', tz],
        ] as const) {
          const curveId = uid();
          animCurveCount++;
          objectsChildren.push(
            node(
              'AnimationCurve',
              [
                { type: 'L', value: curveId },
                { type: 'S', value: '\x00\x01AnimCurve' },
                { type: 'S', value: '' },
              ],
              [
                node('Default', [{ type: 'D', value: 0 }]),
                node('KeyVer', [{ type: 'I', value: 4008 }]),
                node('KeyTime', [{ type: 'l', value: timesTicks }]),
                node('KeyValueFloat', [{ type: 'f', value: vals }]),
                node('KeyAttrFlags', [{ type: 'i', value: [24836] }]),
                node('KeyAttrDataFloat', [{ type: 'f', value: [0, 0, 0, 0] }]),
                node('KeyAttrRefCount', [{ type: 'i', value: [vals.length] }]),
              ],
            ),
          );
          connectOP(curveId, cnId, axis);
        }
      }
    }
  }

  // Restore original live bone transforms
  for (let i = 0; i < bones.length; i++) {
    bones[i].quaternion.copy(savedRot[i]);
    bones[i].position.copy(savedPos[i]);
  }
  if (bones[0]) bones[0].updateMatrixWorld(true);

  const timeMode = bakeFps === 60 ? 14 : 6; // FBX TimeMode: 6 = 30fps, 14 = 60fps
  const rootNodes: FbxNode[] = [
    node('FBXHeaderExtension', [], [
      node('FBXHeaderVersion', [{ type: 'I', value: 1003 }]),
      node('FBXVersion', [{ type: 'I', value: 7400 }]),
      node('EncryptionType', [{ type: 'I', value: 0 }]),
      node('Creator', [{ type: 'S', value: 'RigForge Studio UE5 Pipeline' }]),
    ]),
    node('GlobalSettings', [], [
      node('Version', [{ type: 'I', value: 1000 }]),
      node('Properties70', [], [
        propP('UpAxis', 'int', 'Integer', '', [{ type: 'I', value: 1 }]),
        propP('UpAxisSign', 'int', 'Integer', '', [{ type: 'I', value: 1 }]),
        propP('FrontAxis', 'int', 'Integer', '', [{ type: 'I', value: 2 }]),
        propP('FrontAxisSign', 'int', 'Integer', '', [{ type: 'I', value: 1 }]),
        propP('CoordAxis', 'int', 'Integer', '', [{ type: 'I', value: 0 }]),
        propP('CoordAxisSign', 'int', 'Integer', '', [{ type: 'I', value: 1 }]),
        propP('UnitScaleFactor', 'double', 'Number', '', [{ type: 'D', value: 100.0 }]),
        propP('TimeMode', 'enum', '', '', [{ type: 'I', value: timeMode }]),
      ]),
    ]),
    node('Documents', [], [
      node('Count', [{ type: 'I', value: 1 }]),
      node('Document', [{ type: 'L', value: 1n }, { type: 'S', value: '' }, { type: 'S', value: 'Scene' }], [
        node('RootNode', [{ type: 'L', value: 0n }]),
      ]),
    ]),
    node('References', [], [], true),
    node('Definitions', [], [
      node('Version', [{ type: 'I', value: 100 }]),
      node('Count', [{ type: 'I', value: animStackCount > 0 ? 10 : 6 }]),
      node('ObjectType', [{ type: 'S', value: 'GlobalSettings' }], [node('Count', [{ type: 'I', value: 1 }])]),
      node('ObjectType', [{ type: 'S', value: 'Model' }], [node('Count', [{ type: 'I', value: 1 + bones.length }])]),
      node('ObjectType', [{ type: 'S', value: 'Geometry' }], [node('Count', [{ type: 'I', value: 1 }])]),
      node('ObjectType', [{ type: 'S', value: 'Material' }], [node('Count', [{ type: 'I', value: 1 }])]),
      node('ObjectType', [{ type: 'S', value: 'Deformer' }], [node('Count', [{ type: 'I', value: 1 + activeClusterCount }])]),
      node('ObjectType', [{ type: 'S', value: 'NodeAttribute' }], [node('Count', [{ type: 'I', value: bones.length }])]),
      ...(animStackCount > 0
        ? [
            node('ObjectType', [{ type: 'S', value: 'AnimationStack' }], [node('Count', [{ type: 'I', value: animStackCount }])]),
            node('ObjectType', [{ type: 'S', value: 'AnimationLayer' }], [node('Count', [{ type: 'I', value: animLayerCount }])]),
            node('ObjectType', [{ type: 'S', value: 'AnimationCurveNode' }], [node('Count', [{ type: 'I', value: animCurveNodeCount }])]),
            node('ObjectType', [{ type: 'S', value: 'AnimationCurve' }], [node('Count', [{ type: 'I', value: animCurveCount }])]),
          ]
        : []),
    ]),
    node('Objects', [], objectsChildren, true),
    node('Connections', [], connections, true),
    node('Takes', [], takeChildren, true),
  ];

  const writer = new BinaryWriter();
  // FBX 7.4 Magic Header (23 bytes) + Version uint32 (7400)
  writer.writeBytes(textEncoder.encode('Kaydara FBX Binary  '));
  writer.writeUint8(0x00);
  writer.writeUint8(0x1a);
  writer.writeUint8(0x00);
  writer.writeUint32(7400);

  for (const rn of rootNodes) {
    writeNode(writer, rn);
  }
  writer.writeZeros(13);

  // Standard 16-byte FBX footer padding
  writer.writeBytes(
    new Uint8Array([
      0xfa, 0xbc, 0xab, 0x09, 0xd0, 0xc8, 0xd4, 0x66,
      0xb1, 0x76, 0xfb, 0x83, 0x1c, 0xf7, 0x26, 0x7e,
    ]),
  );

  return writer.toUint8Array();
}
