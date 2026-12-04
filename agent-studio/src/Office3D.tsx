import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Html, OrbitControls, OrthographicCamera, Stars } from "@react-three/drei";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import type { AgentDef, TeamDef } from "../shared/types";
import type { AgentState, Handoff } from "./useStudio";

const FLOOR_W = 13;
const FLOOR_D = 10;
const WALL_H = 3.2;

interface Props {
  team: TeamDef;
  agents: Record<string, AgentState>;
  handoffs: Handoff[];
  selected: string | null;
  onSelect: (id: string) => void;
}

export function Office3D({ team, agents, handoffs, selected, onSelect }: Props) {
  const byId = useMemo(() => Object.fromEntries(team.agents.map((a) => [a.id, a])), [team]);
  return (
    <Canvas shadows dpr={[1, 2]} onPointerMissed={() => onSelect("")}>
      <color attach="background" args={["#060a1c"]} />
      <OrthographicCamera makeDefault position={[16, 15, 16]} zoom={42} near={-100} far={200} />
      <FitZoom />
      <OrbitControls
        enablePan={false}
        minZoom={14}
        maxZoom={90}
        minPolarAngle={Math.PI / 5}
        maxPolarAngle={Math.PI / 2.6}
        target={[0, 0, 0]}
      />
      <ambientLight intensity={0.55} />
      <directionalLight
        position={[8, 14, 6]}
        intensity={1.3}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-10}
        shadow-camera-right={10}
        shadow-camera-top={10}
        shadow-camera-bottom={-10}
      />
      <pointLight position={[0, 4, 0]} intensity={8} color="#ffcf8a" distance={14} />

      <Stars radius={60} depth={30} count={2500} factor={3} fade speed={0.6} />
      <Planet />
      <Room />

      {team.agents.map((a) => (
        <Workstation
          key={a.id}
          agent={a}
          state={agents[a.id]}
          selected={selected === a.id}
          onSelect={() => onSelect(a.id)}
        />
      ))}

      {handoffs.map((h) =>
        byId[h.from] && byId[h.to] ? <HandoffOrb key={h.id} from={byId[h.from]} to={byId[h.to]} at={h.at} /> : null,
      )}
    </Canvas>
  );
}

// Tự chỉnh độ phóng to để cả căn phòng vừa khung hình (máy tính lẫn điện thoại).
function FitZoom() {
  const { size, camera } = useThree();
  useEffect(() => {
    const zoom = Math.max(18, Math.min(70, Math.min(size.width / 19, size.height / 13)));
    camera.zoom = zoom;
    camera.updateProjectionMatrix();
  }, [size.width, size.height, camera]);
  return null;
}

function Planet() {
  const ref = useRef<THREE.Group>(null);
  useFrame((_, dt) => {
    if (ref.current) ref.current.rotation.y += dt * 0.05;
  });
  return (
    <group ref={ref} position={[-11, 9, -13]}>
      <mesh>
        <sphereGeometry args={[3.2, 48, 48]} />
        <meshStandardMaterial color="#f2a33a" emissive="#9a4b10" emissiveIntensity={0.5} roughness={0.8} />
      </mesh>
      <mesh rotation={[Math.PI / 2.4, 0, 0.3]}>
        <torusGeometry args={[4.6, 0.12, 8, 96]} />
        <meshBasicMaterial color="#ffd89a" transparent opacity={0.55} />
      </mesh>
    </group>
  );
}

function Room() {
  return (
    <group>
      {/* Sàn gỗ */}
      <mesh position={[0, -0.15, 0]} receiveShadow>
        <boxGeometry args={[FLOOR_W, 0.3, FLOOR_D]} />
        <meshStandardMaterial color="#8a5a3b" roughness={0.7} />
      </mesh>
      {Array.from({ length: 12 }).map((_, i) => (
        <mesh key={i} position={[-FLOOR_W / 2 + (i + 1) * (FLOOR_W / 13), 0.005, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[0.02, FLOOR_D]} />
          <meshBasicMaterial color="#6b4329" />
        </mesh>
      ))}
      {/* Thảm tròn giữa phòng */}
      <mesh position={[0, 0.01, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <circleGeometry args={[2.1, 64]} />
        <meshStandardMaterial color="#3b3550" />
      </mesh>
      <mesh position={[0, 0.015, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[1.95, 2.1, 64]} />
        <meshBasicMaterial color="#f5b942" />
      </mesh>
      {/* Tường sau và tường trái */}
      <mesh position={[0, WALL_H / 2, -FLOOR_D / 2]} receiveShadow>
        <boxGeometry args={[FLOOR_W, WALL_H, 0.2]} />
        <meshStandardMaterial color="#2a2d45" />
      </mesh>
      <mesh position={[-FLOOR_W / 2, WALL_H / 2, 0]} receiveShadow>
        <boxGeometry args={[0.2, WALL_H, FLOOR_D]} />
        <meshStandardMaterial color="#23263b" />
      </mesh>
      {/* Tranh treo tường */}
      {[-4.5, -3, -1.5].map((x, i) => (
        <mesh key={x} position={[x, 2, -FLOOR_D / 2 + 0.12]}>
          <planeGeometry args={[0.9, 1.2]} />
          <meshBasicMaterial color={["#ff8a65", "#4fc3f7", "#ba68c8"][i]} />
        </mesh>
      ))}
      {/* Màn hình lớn */}
      <mesh position={[3, 1.9, -FLOOR_D / 2 + 0.12]}>
        <planeGeometry args={[4.2, 1.8]} />
        <meshBasicMaterial color="#0d1a3a" />
      </mesh>
      {/* Cây cảnh */}
      {[
        [-5.8, -4.3],
        [5.8, -4.3],
        [-5.8, 4.3],
        [5.8, 4.3],
      ].map(([x, z]) => (
        <group key={`${x}${z}`} position={[x, 0, z]}>
          <mesh position={[0, 0.25, 0]} castShadow>
            <cylinderGeometry args={[0.22, 0.18, 0.5, 16]} />
            <meshStandardMaterial color="#5d4037" />
          </mesh>
          <mesh position={[0, 0.8, 0]} castShadow>
            <icosahedronGeometry args={[0.45, 0]} />
            <meshStandardMaterial color="#43a047" flatShading />
          </mesh>
        </group>
      ))}
    </group>
  );
}

const STATUS_LABEL: Record<string, string> = {
  idle: "Sẵn sàng",
  planning: "Đang lên kế hoạch",
  working: "Đang làm",
  done: "Xong",
  error: "Lỗi",
};

function Workstation({
  agent,
  state,
  selected,
  onSelect,
}: {
  agent: AgentDef;
  state?: AgentState;
  selected: boolean;
  onSelect: () => void;
}) {
  const status = state?.status ?? "idle";
  const busy = status === "working" || status === "planning";
  const body = useRef<THREE.Group>(null);
  const halo = useRef<THREE.Mesh>(null);
  const facing = THREE.MathUtils.degToRad(agent.facing ?? 0);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime();
    if (body.current) {
      body.current.position.y = busy ? Math.abs(Math.sin(t * 6)) * 0.08 : Math.sin(t * 1.5 + agent.desk[0]) * 0.02;
      body.current.rotation.y = status === "planning" ? Math.sin(t * 2) * 0.5 : 0;
    }
    if (halo.current) {
      const s = 1 + Math.sin(t * 3) * 0.08;
      halo.current.scale.set(s, s, s);
    }
  });

  const monitorColor = status === "error" ? "#ff5252" : busy ? agent.color : status === "done" ? "#66bb6a" : "#1c2340";
  const preview = busy
    ? state?.lastTool ?? state?.output.slice(-90).replace(/!?\[[^\]]*\]\([^)]*\)/g, "").replace(/[#*_`>\n]+/g, " ").trim()
    : "";

  return (
    <group
      position={[agent.desk[0], 0, agent.desk[1]]}
      rotation={[0, facing, 0]}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onPointerOver={() => (document.body.style.cursor = "pointer")}
      onPointerOut={() => (document.body.style.cursor = "")}
    >
      {/* Bàn: bàn tròn cho điều phối, bàn chữ nhật cho người khác */}
      {agent.coordinator ? (
        <mesh position={[0, 0.45, 0.75]} castShadow receiveShadow>
          <cylinderGeometry args={[0.9, 0.9, 0.08, 40]} />
          <meshStandardMaterial color="#d7ccc8" />
        </mesh>
      ) : (
        <mesh position={[0, 0.45, 0.65]} castShadow receiveShadow>
          <boxGeometry args={[1.3, 0.08, 0.7]} />
          <meshStandardMaterial color="#cfd8dc" />
        </mesh>
      )}
      <mesh position={[0, 0.22, 0.65]}>
        <cylinderGeometry args={[0.05, 0.05, 0.45, 8]} />
        <meshStandardMaterial color="#555" />
      </mesh>
      {/* Màn hình */}
      <mesh position={[0, 0.78, 0.85]} castShadow>
        <boxGeometry args={[0.7, 0.45, 0.04]} />
        <meshStandardMaterial color="#111" />
      </mesh>
      <mesh position={[0, 0.78, 0.826]} rotation={[0, Math.PI, 0]}>
        <planeGeometry args={[0.64, 0.39]} />
        <meshBasicMaterial color={monitorColor} />
      </mesh>
      {busy && <pointLight position={[0, 0.8, 0.6]} intensity={1.5} distance={2} color={agent.color} />}

      {/* Nhân vật */}
      <group ref={body}>
        <mesh position={[0, 0.5, 0]} castShadow>
          <capsuleGeometry args={[0.22, 0.42, 6, 16]} />
          <meshStandardMaterial color={agent.color} roughness={0.5} />
        </mesh>
        <mesh position={[0, 1.08, 0]} castShadow>
          <sphereGeometry args={[0.2, 24, 24]} />
          <meshStandardMaterial color="#f1c7a3" />
        </mesh>
        <mesh position={[0, 1.18, -0.02]}>
          <sphereGeometry args={[0.205, 24, 24, 0, Math.PI * 2, 0, Math.PI / 2.2]} />
          <meshStandardMaterial color="#2b1d16" />
        </mesh>
      </group>

      {/* Vòng sáng dưới chân */}
      {(selected || status === "done" || status === "error") && (
        <mesh ref={halo} position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
          <ringGeometry args={[0.4, 0.5, 40]} />
          <meshBasicMaterial
            color={selected ? "#ffffff" : status === "error" ? "#ff5252" : "#66bb6a"}
            transparent
            opacity={0.85}
          />
        </mesh>
      )}

      <Html position={[0, 1.7, 0]} center zIndexRange={[20, 0]}>
        <div className={`tag ${status} ${selected ? "selected" : ""}`} onClick={onSelect}>
          <div className="tag-name">
            <span className="dot" style={{ background: agent.color }} />
            {agent.name}
          </div>
          <div className="tag-role">
            {agent.role} · {STATUS_LABEL[status]}
          </div>
          {preview && <div className="bubble">{state?.lastTool ? preview : `…${preview}`}</div>}
        </div>
      </Html>
    </group>
  );
}

function HandoffOrb({ from, to, at }: { from: AgentDef; to: AgentDef; at: number }) {
  const ref = useRef<THREE.Mesh>(null);
  const a = new THREE.Vector3(from.desk[0], 1.2, from.desk[1]);
  const b = new THREE.Vector3(to.desk[0], 1.2, to.desk[1]);
  const mid = a.clone().lerp(b, 0.5).setY(2.8);
  const curve = useMemo(() => new THREE.QuadraticBezierCurve3(a, mid, b), [from.id, to.id]);
  useFrame(() => {
    if (!ref.current) return;
    const p = Math.min(1, (Date.now() - at) / 1200);
    ref.current.position.copy(curve.getPoint(p));
    ref.current.visible = p < 1;
  });
  return (
    <mesh ref={ref}>
      <sphereGeometry args={[0.12, 16, 16]} />
      <meshBasicMaterial color="#ffe082" />
      <pointLight intensity={3} distance={2.5} color="#ffe082" />
    </mesh>
  );
}
