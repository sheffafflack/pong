import * as THREE from "three";
import { SoundManager } from "./Sound";

// --- Dimensions (loosely based on real ping-pong proportions) ---
const TABLE_W = 16;
const TABLE_L = 30;
const TABLE_TOP_Y = 8;
const TABLE_THICKNESS = 0.4;
const NET_H = 1.5;
const NET_THICKNESS = 0.08;
const NET_OVERHANG = 0.6;

const BALL_R = 0.28;
const PADDLE_R = 1.9;
const PADDLE_HIT_R = 3.0; // slightly larger than visual disc for forgiveness
const PADDLE_T = 0.22;
const DEBUG = false;
const PADDLE_HANDLE_W = 0.5;
const PADDLE_HANDLE_H = 1.4;
const PADDLE_HANDLE_T = 0.35;

const PLAYER_Z = TABLE_L / 2 - 1.2;
const AI_Z = -TABLE_L / 2 + 1.2;

// --- Physics ---
const GRAVITY = -28;
const TABLE_RESTITUTION = 0.86;
const NET_RESTITUTION = 0.35;
const PADDLE_RESTITUTION = 0.97;

// --- Gameplay ---
const WIN_SCORE = 11;
const PRO_BASE_SPEED = 34;
const LEARNER_BASE_SPEED = 29;
const BRAIN_KEY = "pong-punishment-qbrain-v3";
const FIXED_DT = 1 / 120;
const AIM_LANES = [-6, -3, 0, 3, 6];

export type GameState = "idle" | "serving" | "playing" | "gameOver";

export interface ScoreSnapshot {
  player: number;
  ai: number;
  state: GameState;
  message: string;
  winner: "player" | "ai" | null;
  muted: boolean;
  speed: number;
  trainingGames: number;
  learnerWins: number;
  epsilon: number;
  matchesPlayed: number;
  pointsPlayed: number;
  playerHits: number;
  aiHits: number;
  learnerRewards: number;
  learnerPunishments: number;
  lastReward: number;
  averageQ: number;
  paused: boolean;
}

type Side = "player" | "ai";

export class Game {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private clock = new THREE.Clock();
  private rafId = 0;

  private ball!: THREE.Mesh;
  private ballMarker!: THREE.Mesh;
  private playerPaddle!: THREE.Group;
  private aiPaddle!: THREE.Group;

  private ballVel = new THREE.Vector3();
  private ballPos = new THREE.Vector3();
  private prevBallPos = new THREE.Vector3();

  private playerPos = new THREE.Vector3(0, TABLE_TOP_Y + 2, PLAYER_Z);
  private aiPos = new THREE.Vector3(0, TABLE_TOP_Y + 2, AI_Z);
  private simulationSpeed = 30;
  private accumulator = 0;
  private qTable: number[][] = Array.from({ length: 6 }, () => Array(5).fill(0));
  private movementQ: number[][] = Array.from({ length: 15 }, () => Array(9).fill(0));
  private epsilon = 1.0;
  private trainingGames = 0;
  private learnerWins = 0;
  private matchesPlayed = 0;
  private pointsPlayed = 0;
  private playerHits = 0;
  private aiHits = 0;
  private learnerRewards = 0;
  private learnerPunishments = 0;
  private lastReward = 0;
  private uiAccumulator = 0;
  private paused = false;
  private pendingState = -1;
  private pendingAction = -1;
  private movementState = -1;
  private movementAction = -1;
  private movementDistance = 0;
  private movementDecisionTimer = 0;
  private updatesSinceSave = 0;
  private servicePoints = 0;

  private state: GameState = "idle";
  private playerScore = 0;
  private aiScore = 0;
  private message = "Click to serve";
  private winner: Side | null = null;
  private lastHitter: Side | null = null;
  private servingSide: Side = "player";

  // Expected sequence of bounce sides since last paddle contact / serve.
  // - Serve: ["server_side", "receiver_side"] (must bounce on own side first, then opponent)
  // - Rally: ["opponent_side"] (must bounce on opponent's side after a hit)
  // Empty = ball is "in play"; opponent should hit before any further bounce.
  private bounceQueue: Side[] = [];
  // True between serve() and the serve's second table bounce — used to enforce
  // the diagonal-serve rule (first/second bounce must be on opposite x-halves).
  private inServe = false;
  private sound = new SoundManager();


  private container: HTMLElement;
  private onChange: (snapshot: ScoreSnapshot) => void;

  constructor(container: HTMLElement, onChange: (s: ScoreSnapshot) => void) {
    this.container = container;
    this.onChange = onChange;

    this.renderer = new THREE.WebGLRenderer({ antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(container.clientWidth, container.clientHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.classList.add("game-canvas");

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x2b1a0c);
    this.scene.fog = new THREE.Fog(0x2b1a0c, 50, 120);

    this.camera = new THREE.PerspectiveCamera(
      42,
      container.clientWidth / container.clientHeight,
      0.1,
      200
    );
    this.camera.position.set(0, 23, 42);
    this.camera.lookAt(0, TABLE_TOP_Y, -1);

    this.buildLights();
    this.buildFloor();
    this.buildTable();
    this.buildNet();
    this.buildPaddles();
    this.buildBall();

    this.loadBrain();
    this.state = "idle";
    this.message = "READY";
    this.ballPos.set(0, TABLE_TOP_Y + 3, 0);
    this.syncBallMesh();

    window.addEventListener("resize", this.handleResize);

    this.notify();
    this.loop();
  }

  dispose() {
    cancelAnimationFrame(this.rafId);
    window.removeEventListener("resize", this.handleResize);
    this.renderer.dispose();
    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
    this.scene.traverse((obj) => {
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
        const mat = obj.material as THREE.Material | THREE.Material[];
        if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
        else mat.dispose();
      }
    });
  }

  start = () => {
    if (this.state === "gameOver") { this.playerScore = 0; this.aiScore = 0; this.winner = null; }
    this.paused = false;
    this.servingSide = "player"; this.servicePoints = 0;
    this.resetForServe("player"); this.notify();
  };

  restart = () => {
    this.playerScore = 0;
    this.aiScore = 0;
    this.paused = false;
    this.winner = null;
    this.lastHitter = null;
    this.bounceQueue = [];
    this.inServe = false;
    this.servingSide = "player";
    this.servicePoints = 0;
    this.state = "idle";
    this.message = "Click to serve";
    this.resetForServe("player");
    this.notify();
  };

  togglePause = () => { this.paused = !this.paused; this.notify(); };

  toggleMute = () => {
    this.sound.setMuted(!this.sound.isMuted());
    this.notify();
  };

  setSpeed = (speed: number) => {
    this.simulationSpeed = THREE.MathUtils.clamp(speed, 1, 30);
    this.notify();
  };

  resetBrain = () => {
    this.qTable = Array.from({ length: 6 }, () => Array(5).fill(0));
    this.movementQ = Array.from({ length: 15 }, () => Array(9).fill(0));
    this.matchesPlayed = 0; this.pointsPlayed = 0; this.playerHits = 0; this.aiHits = 0;
    this.learnerRewards = 0; this.learnerPunishments = 0; this.lastReward = 0;
    this.epsilon = 1.0; this.trainingGames = 0; this.learnerWins = 0; this.updatesSinceSave = 0;
    this.pendingState = -1; this.pendingAction = -1;
    this.movementState = -1; this.movementAction = -1; this.movementDecisionTimer = 0;
    try { localStorage.removeItem(BRAIN_KEY); } catch { /* unavailable */ }
    this.notify();
  };

  private loadBrain() {
    try {
      // Deliberately discard the previous learner policy: this release starts a fresh punishment-based brain.
      localStorage.removeItem("pong-selfplay-qbrain-v1");
      localStorage.removeItem("pong-punishment-qbrain-v2");
      const raw = localStorage.getItem(BRAIN_KEY); if (!raw) return;
      const saved = JSON.parse(raw) as { q?: number[][]; movementQ?: number[][]; epsilon?: number; games?: number; wins?: number; rewards?: number; punishments?: number };
      if (Array.isArray(saved.q) && saved.q.length === 6 && saved.q.every(row => Array.isArray(row) && row.length === 5)) this.qTable = saved.q.map(row => row.map(v => Number.isFinite(v) ? v : 0));
      if (Array.isArray(saved.movementQ) && saved.movementQ.length === 15 && saved.movementQ.every(row => Array.isArray(row) && row.length === 9)) this.movementQ = saved.movementQ.map(row => row.map(v => Number.isFinite(v) ? v : 0));
      if (Number.isFinite(saved.epsilon)) this.epsilon = THREE.MathUtils.clamp(saved.epsilon!, 0.08, 1.0);
      this.trainingGames = Number(saved.games) || 0; this.learnerWins = Number(saved.wins) || 0;
      this.learnerRewards = Number(saved.rewards) || 0; this.learnerPunishments = Number(saved.punishments) || 0;
    } catch { /* clean brain */ }
  }

  private saveBrain() {
    try { localStorage.setItem(BRAIN_KEY, JSON.stringify({ q: this.qTable, movementQ: this.movementQ, epsilon: this.epsilon, games: this.trainingGames, wins: this.learnerWins, rewards: this.learnerRewards, punishments: this.learnerPunishments })); } catch { /* unavailable */ }
  }

  // --- Build helpers ---

  private buildLights() {
    const ambient = new THREE.AmbientLight(0xffffff, 0.55);
    this.scene.add(ambient);

    const dir = new THREE.DirectionalLight(0xffffff, 0.95);
    dir.position.set(8, 24, 12);
    dir.castShadow = true;
    dir.shadow.mapSize.set(2048, 2048);
    dir.shadow.camera.left = -20;
    dir.shadow.camera.right = 20;
    dir.shadow.camera.top = 20;
    dir.shadow.camera.bottom = -20;
    dir.shadow.camera.near = 1;
    dir.shadow.camera.far = 60;
    dir.shadow.bias = -0.0005;
    this.scene.add(dir);

    const rim = new THREE.DirectionalLight(0xffe2b8, 0.25);
    rim.position.set(-12, 8, -10);
    this.scene.add(rim);
  }

  private buildFloor() {
    const tex = makeWoodTexture();
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(4, 4);
    const geo = new THREE.PlaneGeometry(140, 140);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.85,
      metalness: 0.05,
    });
    const floor = new THREE.Mesh(geo, mat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    floor.receiveShadow = true;
    this.scene.add(floor);
  }

  private buildTable() {
    // Body
    const bodyGeo = new THREE.BoxGeometry(TABLE_W, TABLE_TOP_Y, TABLE_L);
    const bodyMat = new THREE.MeshStandardMaterial({
      color: 0x0a6b35,
      roughness: 0.6,
      metalness: 0.05,
    });
    const body = new THREE.Mesh(bodyGeo, bodyMat);
    body.position.y = TABLE_TOP_Y / 2;
    body.castShadow = true;
    body.receiveShadow = true;
    this.scene.add(body);

    // Top with painted lines
    const topTex = makeTableTopTexture();
    const topGeo = new THREE.PlaneGeometry(TABLE_W, TABLE_L);
    const topMat = new THREE.MeshStandardMaterial({
      map: topTex,
      roughness: 0.45,
      metalness: 0.05,
    });
    const top = new THREE.Mesh(topGeo, topMat);
    top.rotation.x = -Math.PI / 2;
    top.position.y = TABLE_TOP_Y + 0.005;
    top.receiveShadow = true;
    this.scene.add(top);

    // Legs (decorative)
    const legGeo = new THREE.BoxGeometry(0.6, TABLE_TOP_Y, 0.6);
    const legMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const legPositions: [number, number][] = [
      [-TABLE_W / 2 + 0.6, -TABLE_L / 2 + 0.6],
      [TABLE_W / 2 - 0.6, -TABLE_L / 2 + 0.6],
      [-TABLE_W / 2 + 0.6, TABLE_L / 2 - 0.6],
      [TABLE_W / 2 - 0.6, TABLE_L / 2 - 0.6],
    ];
    for (const [x, z] of legPositions) {
      const leg = new THREE.Mesh(legGeo, legMat);
      leg.position.set(x, TABLE_TOP_Y / 2 - TABLE_THICKNESS, z);
      leg.castShadow = true;
      this.scene.add(leg);
    }
  }

  private buildNet() {
    const group = new THREE.Group();

    const meshTex = makeNetTexture();
    meshTex.wrapS = meshTex.wrapT = THREE.RepeatWrapping;
    meshTex.repeat.set(8, 1);
    const meshGeo = new THREE.PlaneGeometry(TABLE_W + NET_OVERHANG * 2, NET_H);
    const meshMat = new THREE.MeshStandardMaterial({
      map: meshTex,
      transparent: true,
      side: THREE.DoubleSide,
      roughness: 0.95,
      alphaTest: 0.05,
    });
    const front = new THREE.Mesh(meshGeo, meshMat);
    front.position.set(0, TABLE_TOP_Y + NET_H / 2, 0);
    front.castShadow = true;
    group.add(front);

    // Top tape
    const tapeGeo = new THREE.BoxGeometry(
      TABLE_W + NET_OVERHANG * 2,
      0.12,
      NET_THICKNESS + 0.05
    );
    const tapeMat = new THREE.MeshStandardMaterial({ color: 0xffffff });
    const tape = new THREE.Mesh(tapeGeo, tapeMat);
    tape.position.set(0, TABLE_TOP_Y + NET_H, 0);
    tape.castShadow = true;
    group.add(tape);

    // Side posts
    const postGeo = new THREE.CylinderGeometry(0.08, 0.08, NET_H + 0.2, 12);
    const postMat = new THREE.MeshStandardMaterial({ color: 0x111111 });
    for (const x of [-TABLE_W / 2 - NET_OVERHANG, TABLE_W / 2 + NET_OVERHANG]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(x, TABLE_TOP_Y + NET_H / 2, 0);
      post.castShadow = true;
      group.add(post);
    }

    this.scene.add(group);
  }

  private buildPaddles() {
    this.playerPaddle = makePaddle(0xc83232, 0x402020);
    this.playerPaddle.position.copy(this.playerPos);
    this.playerPaddle.rotation.y = Math.PI; // face -z (toward AI)
    this.playerPaddle.rotation.x = -0.15;
    this.scene.add(this.playerPaddle);

    this.aiPaddle = makePaddle(0x1f6f1f, 0x224022);
    this.aiPaddle.position.copy(this.aiPos);
    this.aiPaddle.rotation.x = 0.15;
    this.scene.add(this.aiPaddle);
  }

  private buildBall() {
    const geo = new THREE.SphereGeometry(BALL_R, 24, 16);
    const mat = new THREE.MeshStandardMaterial({
      color: 0xc8eaff,
      emissive: 0x4a90c8,
      emissiveIntensity: 0.25,
      roughness: 0.35,
      metalness: 0.0,
    });
    this.ball = new THREE.Mesh(geo, mat);
    this.ball.castShadow = true;
    this.scene.add(this.ball);

    // Faint marker on the table tracking ball x/z — helps the player read
    // where the ball is when it's high in flight.
    const markerGeo = new THREE.RingGeometry(0.25, 0.45, 24);
    const markerMat = new THREE.MeshBasicMaterial({
      color: 0xc8eaff,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.ballMarker = new THREE.Mesh(markerGeo, markerMat);
    this.ballMarker.rotation.x = -Math.PI / 2;
    this.ballMarker.position.y = TABLE_TOP_Y + 0.012;
    this.ballMarker.renderOrder = 2;
    this.scene.add(this.ballMarker);
  }

  // --- Input ---

  private handleResize = () => {
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  };

  // --- Game flow ---

  private resetForServe(side: Side, faultReason?: string) {
    this.servingSide = side;
    this.state = "serving";
    this.lastHitter = null;
    this.bounceQueue = [];
    this.inServe = false;
    if (side === "player") {
      this.ballPos.set(this.playerPos.x, TABLE_TOP_Y + 3, PLAYER_Z - 0.6);
      this.message = faultReason ?? "COMPUTER PRO SERVES";
    } else {
      const aiServeX = THREE.MathUtils.randFloat(-3.5, 3.5);
      this.aiPos.x = aiServeX;
      this.ballPos.set(aiServeX, TABLE_TOP_Y + 3, AI_Z + 0.6);
      this.message = faultReason ?? "LEARNING AI SERVES";
    }
    this.ballVel.set(0, 0, 0); this.prevBallPos.copy(this.ballPos);
    window.setTimeout(() => { if (this.state === "serving" && this.servingSide === side) this.serve(); }, Math.max(20, 650 / this.simulationSpeed));
  }

  private serve() {
    if (this.state !== "serving") return;
    this.state = "playing";
    this.message = "";
    // Singles service: own half first, receiver half second. Diagonal service is doubles-only.
    const vyServe = 8.0 + Math.random() * 0.5;
    const vzServe = 13.4 + Math.random() * 0.5;
    const vxServe = THREE.MathUtils.randFloatSpread(1.4);
    if (this.servingSide === "player") {
      this.ballVel.set(vxServe, vyServe, -vzServe);
      this.lastHitter = "player";
      this.bounceQueue = ["player", "ai"];
    } else {
      this.ballVel.set(vxServe, vyServe, vzServe);
      this.lastHitter = "ai";
      this.bounceQueue = ["ai", "player"];
    }
    this.inServe = true;
    if (DEBUG) {
      console.log(
        `[serve] ${this.servingSide} | pos=`, this.ballPos.toArray(),
        `vel=`, this.ballVel.toArray(),
        `queue=`, this.bounceQueue
      );
    }
    this.sound.paddleHit(0.7);
    this.notify();
  }

  private awardPoint(to: Side, faultReason?: string) {
    this.finishLearnerMovement(to === "ai" ? 2.0 : -2.0);
    this.updateTrainingReward(to);
    this.pointsPlayed++;
    if (to === "player") this.playerScore++; else this.aiScore++;
    if ((this.playerScore >= WIN_SCORE || this.aiScore >= WIN_SCORE) && Math.abs(this.playerScore - this.aiScore) >= 2) {
      this.winner = this.playerScore > this.aiScore ? "player" : "ai";
      this.matchesPlayed++;
      this.state = "gameOver";
      this.message = this.winner === "player" ? "COMPUTER PRO WINS" : "LEARNING AI WINS";
      this.sound.win(this.winner === "ai"); this.notify(); return;
    }
    this.sound.score(to === "player");
    const interval = this.playerScore >= 10 && this.aiScore >= 10 ? 1 : 2;
    this.servicePoints++;
    if (this.servicePoints >= interval) { this.servingSide = this.servingSide === "player" ? "ai" : "player"; this.servicePoints = 0; }
    this.resetForServe(this.servingSide, faultReason); this.notify();
  }

  // --- Loop ---

  private loop = () => {
    this.rafId = requestAnimationFrame(this.loop);
    const frameDt = Math.min(this.clock.getDelta(), 0.05);
    if (this.paused) { this.uiAccumulator += frameDt; if (this.uiAccumulator >= 0.12) { this.uiAccumulator = 0; this.notify(); } this.renderer.render(this.scene, this.camera); return; }
    this.accumulator += frameDt * this.simulationSpeed;
    let steps = 0;
    while (this.accumulator >= FIXED_DT && steps < 180) { this.update(FIXED_DT); this.accumulator -= FIXED_DT; steps++; }
    this.uiAccumulator += frameDt;
    if (this.uiAccumulator >= 0.12) { this.uiAccumulator = 0; this.notify(); }
    this.renderer.render(this.scene, this.camera);
  };

  private update(dt: number) {
    this.updateControllers(dt);
    this.playerPaddle.position.copy(this.playerPos);
    this.aiPaddle.position.copy(this.aiPos);

    if (this.state === "serving") {
      // Ball hovers at a fixed height during serve so trajectory is consistent
      // regardless of where the cursor is — only x is set from the paddle.
      if (this.servingSide === "player") {
        this.ballPos.set(
          this.playerPaddle.position.x,
          TABLE_TOP_Y + 3,
          PLAYER_Z - 0.5
        );
      } else {
        this.ballPos.set(this.aiPos.x, TABLE_TOP_Y + 3, AI_Z + 0.5);
      }
      this.syncBallMesh();
      this.prevBallPos.copy(this.ballPos);
      return;
    }

    if (this.state !== "playing") {
      this.syncBallMesh();
      return;
    }

    this.prevBallPos.copy(this.ballPos);
    this.ballVel.y += GRAVITY * dt;
    this.ballPos.addScaledVector(this.ballVel, dt);

    // --- Collisions ---

    // Table top
    if (
      this.ballPos.y - BALL_R < TABLE_TOP_Y &&
      this.ballVel.y < 0 &&
      Math.abs(this.ballPos.x) < TABLE_W / 2 + 0.4 &&
      Math.abs(this.ballPos.z) < TABLE_L / 2 + 0.4
    ) {
      this.ballPos.y = TABLE_TOP_Y + BALL_R;
      const impactSpeed = Math.abs(this.ballVel.y);
      this.ballVel.y = -this.ballVel.y * TABLE_RESTITUTION;
      this.ballVel.x *= 0.985;
      this.ballVel.z *= 0.985;
      this.sound.tableBounce(THREE.MathUtils.clamp(impactSpeed / 12, 0.3, 1.2));

      // Enforce bounce-side rules
      const bounceSide: Side = this.ballPos.z < 0 ? "ai" : "player";
      if (DEBUG) {
        console.log(
          `[bounce] side=${bounceSide} at z=${this.ballPos.z.toFixed(2)} y=${this.ballPos.y.toFixed(2)} ` +
            `lastHitter=${this.lastHitter} queue=`, [...this.bounceQueue]
        );
      }
      if (this.lastHitter) {
        if (this.bounceQueue.length > 0) {
          const expected = this.bounceQueue[0];
          if (bounceSide !== expected) {
            if (DEBUG) console.log(`[fault wrong-side] expected=${expected} got=${bounceSide}`);
            this.awardPoint(this.lastHitter === "player" ? "ai" : "player");
            return;
          }
          if (this.inServe && this.bounceQueue.length === 1) this.inServe = false;
          this.bounceQueue.shift();
        } else {
          if (DEBUG) console.log(`[double bounce] lastHitter=${this.lastHitter} wins`);
          this.awardPoint(this.lastHitter);
          return;
        }
      }
    }

    // Net (z plane = 0)
    if (
      Math.sign(this.prevBallPos.z) !== Math.sign(this.ballPos.z) &&
      this.ballPos.y < TABLE_TOP_Y + NET_H + BALL_R &&
      Math.abs(this.ballPos.x) < TABLE_W / 2 + NET_OVERHANG
    ) {
      this.ballPos.z = this.prevBallPos.z > 0 ? 0.01 : -0.01;
      this.ballVel.z = -this.ballVel.z * NET_RESTITUTION;
      this.ballVel.x *= 0.5;
      this.ballVel.y = Math.max(this.ballVel.y, 1.5);
      this.sound.netHit();
    }

    // Paddles
    if (this.tryPaddleHit(this.playerPaddle.position, "player")) return;
    if (this.tryPaddleHit(this.aiPaddle.position, "ai")) return;

    // Out of bounds — score
    if (this.ballPos.z > PLAYER_Z + 2.5 || this.ballPos.z < AI_Z - 2.5) {
      if (DEBUG) {
        console.log(
          `[out z] z=${this.ballPos.z.toFixed(2)} queue=`, [...this.bounceQueue],
          `lastHitter=${this.lastHitter}`
        );
      }
      if (this.bounceQueue.length > 0 && this.lastHitter) {
        this.awardPoint(this.lastHitter === "player" ? "ai" : "player");
      } else {
        this.awardPoint(this.ballPos.z > 0 ? "ai" : "player");
      }
      return;
    }
    if (this.ballPos.y < TABLE_TOP_Y - 6) {
      if (DEBUG) {
        console.log(
          `[fell off] pos=(${this.ballPos.x.toFixed(2)},${this.ballPos.y.toFixed(2)},${this.ballPos.z.toFixed(2)}) ` +
            `queue=`, [...this.bounceQueue], `lastHitter=${this.lastHitter}`
        );
      }
      if (this.bounceQueue.length > 0 && this.lastHitter) {
        this.awardPoint(this.lastHitter === "player" ? "ai" : "player");
      } else if (this.lastHitter) {
        this.awardPoint(this.lastHitter);
      } else {
        this.awardPoint("ai");
      }
      return;
    }

    this.syncBallMesh();
  }

  private syncBallMesh() {
    this.ball.position.copy(this.ballPos);
    this.ballMarker.position.x = this.ballPos.x;
    this.ballMarker.position.z = this.ballPos.z;
    // Marker grows and fades as the ball gets higher off the table.
    const heightAbove = Math.max(0, this.ballPos.y - TABLE_TOP_Y - BALL_R);
    const scale = 1 + heightAbove * 0.18;
    this.ballMarker.scale.setScalar(scale);
    const mat = this.ballMarker.material as THREE.MeshBasicMaterial;
    mat.opacity = THREE.MathUtils.clamp(0.65 - heightAbove * 0.05, 0.18, 0.65);
  }

  private tryPaddleHit(paddle: THREE.Vector3, side: Side): boolean {
    const prevSide = this.prevBallPos.z - paddle.z;
    const currSide = this.ballPos.z - paddle.z;
    // For player paddle (positive z), hit when ball is moving +z and crosses paddle plane.
    // For AI paddle (negative z), hit when ball is moving -z and crosses paddle plane.
    const movingTowardPaddle =
      (side === "player" && this.ballVel.z > 0) ||
      (side === "ai" && this.ballVel.z < 0);
    if (!movingTowardPaddle) return false;
    if (Math.sign(prevSide) === Math.sign(currSide)) return false;

    const dx = this.ballPos.x - paddle.x;
    const dy = this.ballPos.y - paddle.y;
    const dist = Math.hypot(dx, dy);
    if (dist > PADDLE_HIT_R) {
      if (DEBUG) {
        console.log(
          `[miss ${side}] ball=(${this.ballPos.x.toFixed(2)},${this.ballPos.y.toFixed(2)},${this.ballPos.z.toFixed(2)}) ` +
            `paddle=(${paddle.x.toFixed(2)},${paddle.y.toFixed(2)},${paddle.z.toFixed(2)}) ` +
            `dx=${dx.toFixed(2)} dy=${dy.toFixed(2)} dist=${dist.toFixed(2)} (need ≤${PADDLE_HIT_R})`
        );
      }
      return false;
    }

    // Volley fault: hitter is hitting before the ball has bounced on their own side
    // (queue still expects a bounce on their side first).
    if (this.bounceQueue.length > 0 && this.bounceQueue[0] === side) {
      if (DEBUG) console.log(`[volley fault ${side}] queue=`, this.bounceQueue);
      this.awardPoint(side === "player" ? "ai" : "player");
      return true;
    }

    if (side === "player") {
      this.playerHits++;
      // A successful return by the expert is negative feedback for the learner's previous shot.
      this.applyLearnerFeedback(-0.25, true);
      this.finishLearnerMovement(-1.5);
    } else { this.aiHits++; this.finishLearnerMovement(2.0); }
    this.ballPos.z = paddle.z + (side === "player" ? -BALL_R : BALL_R);
    const baseReturn = side === "player" ? -1 : 1;
    const fwdSpeed = Math.max(Math.abs(this.ballVel.z) * PADDLE_RESTITUTION, 22);
    this.ballVel.z = baseReturn * fwdSpeed;
    this.ballVel.y = 10.8 + THREE.MathUtils.clamp(dy * 0.28, -1.2, 1.8);
    const targetX = side === "ai" ? AIM_LANES[this.chooseLearnerAction(this.learnerStateAtContact())] : (this.aiPos.x >= 0 ? -5.8 : 5.8);
    const flightTime = Math.abs(PLAYER_Z - AI_Z) / fwdSpeed;
    this.ballVel.x = THREE.MathUtils.clamp((targetX - this.ballPos.x) / flightTime, -8.5, 8.5);
    if (dist < PADDLE_R * 0.4) this.ballVel.multiplyScalar(1.025);
    const cap = 36; if (this.ballVel.length() > cap) this.ballVel.setLength(cap);

    // Rally hit: must bounce on opponent's side before opponent returns.
    this.lastHitter = side;
    this.bounceQueue = [side === "player" ? "ai" : "player"];
    this.inServe = false;
    this.sound.paddleHit(THREE.MathUtils.clamp(this.ballVel.length() / 22, 0.6, 1.2));
    if (DEBUG) {
      console.log(
        `[hit ${side}] dist=${dist.toFixed(2)} dx=${dx.toFixed(2)} dy=${dy.toFixed(2)} ` +
          `outVel=`, this.ballVel.toArray().map((v) => +v.toFixed(2))
      );
    }
    return false;
  }

  private predictIntercept(side: Side): THREE.Vector2 | null {
    const toward = side === "player" ? this.ballVel.z > 0 : this.ballVel.z < 0;
    if (!toward || this.state !== "playing") return null;
    const plane = side === "player" ? PLAYER_Z : AI_Z;
    let x = this.ballPos.x, y = this.ballPos.y, z = this.ballPos.z;
    let vx = this.ballVel.x, vy = this.ballVel.y, vz = this.ballVel.z;
    let canHit = !(this.bounceQueue.length > 0 && this.bounceQueue[0] === side);
    const h = 1 / 240;
    for (let i = 0; i < 1200; i++) {
      const oz = z, ox = x, oy = y;
      vy += GRAVITY * h; x += vx * h; y += vy * h; z += vz * h;
      if (y - BALL_R <= TABLE_TOP_Y && vy < 0 && Math.abs(x) <= TABLE_W / 2 && Math.abs(z) <= TABLE_L / 2) {
        y = TABLE_TOP_Y + BALL_R; vy = -vy * TABLE_RESTITUTION; vx *= 0.985; vz *= 0.985;
        if ((z < 0 ? "ai" : "player") === side) canHit = true;
      }
      if (oz * z <= 0 && oz !== z && y < TABLE_TOP_Y + NET_H + BALL_R && Math.abs(x) < TABLE_W / 2 + NET_OVERHANG) {
        z = oz > 0 ? 0.01 : -0.01; vz = -vz * NET_RESTITUTION; vx *= 0.5; vy = Math.max(vy, 1.5);
      }
      const crossed = side === "player" ? oz < plane && z >= plane : oz > plane && z <= plane;
      if (crossed && canHit) { const t = THREE.MathUtils.clamp((plane - oz) / (z - oz), 0, 1); return new THREE.Vector2(ox + (x - ox) * t, oy + (y - oy) * t); }
      if (Math.abs(z) > TABLE_L / 2 + 4 || y < TABLE_TOP_Y - 8) break;
    }
    return null;
  }

  private moveAgent(position: THREE.Vector3, side: Side, dt: number, speed: number) {
    const target = this.predictIntercept(side);
    const tx = THREE.MathUtils.clamp(target?.x ?? 0, -TABLE_W / 2 - 0.7, TABLE_W / 2 + 0.7);
    const ty = THREE.MathUtils.clamp(target?.y ?? TABLE_TOP_Y + 2.2, TABLE_TOP_Y + 0.5, TABLE_TOP_Y + 7);
    let dx = tx - position.x, dy = ty - position.y;
    if (side === "ai" && target && this.epsilon > 0.04) { dx += THREE.MathUtils.randFloatSpread(this.epsilon * 1.2); dy += THREE.MathUtils.randFloatSpread(this.epsilon * 0.7); }
    const dist = Math.hypot(dx, dy), step = speed * dt;
    if (dist > step && dist > 1e-6) { position.x += dx / dist * step; position.y += dy / dist * step; }
    else { position.x = tx; position.y = ty; }
    position.x = THREE.MathUtils.clamp(position.x, -TABLE_W / 2 - 1, TABLE_W / 2 + 1);
    position.y = THREE.MathUtils.clamp(position.y, TABLE_TOP_Y + 0.4, TABLE_TOP_Y + 7.5);
  }

  private updateControllers(dt: number) {
    this.moveAgent(this.playerPos, "player", dt, PRO_BASE_SPEED);
    this.updateLearnerController(dt);
  }


  // Blank movement policy: learner observes the predicted intercept, but its Q-table
  // alone chooses paddle movement. At epsilon=1 every initial movement is random.
  private updateLearnerController(dt: number) {
    if (this.state !== "playing") return;
    const target = this.predictIntercept("ai");
    if (!target) return;
    this.movementDecisionTimer -= dt;
    if (this.movementDecisionTimer <= 0) {
      const dx = target.x - this.aiPos.x;
      const dy = target.y - this.aiPos.y;
      const nextState = this.encodeMovementState(dx, dy);
      const distance = Math.hypot(dx, dy);
      if (this.movementState >= 0 && this.movementAction >= 0) {
        const reward = THREE.MathUtils.clamp((this.movementDistance - distance) * 0.08, -0.15, 0.15);
        this.updateMovementQ(reward, nextState, false);
      }
      this.movementAction = this.chooseMovementAction(nextState);
      this.movementState = nextState;
      this.movementDistance = distance;
      this.movementDecisionTimer = 0.10;
    }
    const moves = [[-1,-1],[0,-1],[1,-1],[-1,0],[0,0],[1,0],[-1,1],[0,1],[1,1]];
    const move = moves[this.movementAction < 0 ? 4 : this.movementAction];
    const step = LEARNER_BASE_SPEED * dt;
    this.aiPos.x += move[0] * step;
    this.aiPos.y += move[1] * step;
    this.aiPos.x = THREE.MathUtils.clamp(this.aiPos.x, -TABLE_W / 2 - 1, TABLE_W / 2 + 1);
    this.aiPos.y = THREE.MathUtils.clamp(this.aiPos.y, TABLE_TOP_Y + 0.4, TABLE_TOP_Y + 7.5);
  }

  private encodeMovementState(dx: number, dy: number): number {
    const x = dx < -2.5 ? 0 : dx < -0.8 ? 1 : dx > 2.5 ? 4 : dx > 0.8 ? 3 : 2;
    const y = dy < -1.5 ? 0 : dy > 1.5 ? 2 : 1;
    return y * 5 + x;
  }

  private chooseMovementAction(state: number): number {
    if (Math.random() < this.epsilon) return Math.floor(Math.random() * 9);
    const row = this.movementQ[state];
    const best = Math.max(...row);
    const choices = row.map((v, i) => ({ v, i })).filter(x => x.v === best);
    return choices[Math.floor(Math.random() * choices.length)].i;
  }

  private updateMovementQ(reward: number, nextState: number, terminal: boolean) {
    if (this.movementState < 0 || this.movementAction < 0) return;
    const row = this.movementQ[this.movementState];
    const future = terminal ? 0 : Math.max(...this.movementQ[nextState]);
    const old = row[this.movementAction];
    row[this.movementAction] = old + 0.12 * (reward + 0.88 * future - old);
    this.lastReward = reward;
    if (reward > 0) this.learnerRewards++;
    else if (reward < 0) this.learnerPunishments++;
    this.trainingGames++;
    this.epsilon = Math.max(0.08, this.epsilon * 0.99995);
    this.updatesSinceSave++;
    if (terminal || this.updatesSinceSave >= 25) { this.saveBrain(); this.updatesSinceSave = 0; }
    if (terminal) {
      this.movementState = -1;
      this.movementAction = -1;
      this.movementDecisionTimer = 0;
    }
  }

  private finishLearnerMovement(reward: number) {
    if (this.movementState >= 0 && this.movementAction >= 0) this.updateMovementQ(reward, 0, true);
  }

  private learnerStateAtContact(): number {
    const p = this.predictIntercept("ai"), x = p?.x ?? this.ballPos.x, y = p?.y ?? this.ballPos.y;
    const lane = x < -2.5 ? 0 : x > 2.5 ? 2 : 1;
    return (y > TABLE_TOP_Y + 4 ? 3 : 0) + lane;
  }

  private chooseLearnerAction(state: number): number {
    let action: number;
    if (Math.random() < this.epsilon) action = Math.floor(Math.random() * AIM_LANES.length);
    else {
      const values = this.qTable[state], best = Math.max(...values);
      const options = values.map((v, i) => ({ v, i })).filter(x => x.v === best);
      action = options[Math.floor(Math.random() * options.length)].i;
    }
    this.pendingState = state; this.pendingAction = action; return action;
  }

  private applyLearnerFeedback(reward: number, terminal: boolean) {
    if (this.pendingState < 0 || this.pendingAction < 0) return;
    const row = this.qTable[this.pendingState], old = row[this.pendingAction];
    row[this.pendingAction] = old + 0.2 * (reward - old);
    this.lastReward = reward;
    if (reward > 0) this.learnerRewards++; else this.learnerPunishments++;
    this.trainingGames++;
    if (terminal) { this.pendingState = -1; this.pendingAction = -1; }
    this.epsilon = Math.max(0.035, this.epsilon * 0.9995);
    this.saveBrain();
  }

  private updateTrainingReward(to: Side) {
    const reward = to === "ai" ? 1 : -1;
    this.applyLearnerFeedback(reward, true);
    if (to === "ai") this.learnerWins++;
  }

  private notify() {
    this.onChange({
      player: this.playerScore,
      ai: this.aiScore,
      state: this.state,
      message: this.message,
      winner: this.winner,
      muted: this.sound.isMuted(),
      speed: this.simulationSpeed,
      trainingGames: this.trainingGames,
      learnerWins: this.learnerWins,
      epsilon: this.epsilon,
      matchesPlayed: this.matchesPlayed,
      pointsPlayed: this.pointsPlayed,
      playerHits: this.playerHits,
      aiHits: this.aiHits,
      learnerRewards: this.learnerRewards,
      learnerPunishments: this.learnerPunishments,
      lastReward: this.lastReward,
      averageQ: [...this.qTable.flat(), ...this.movementQ.flat()].reduce((sum, value) => sum + value, 0) / 165,
      paused: this.paused,
    });
  }
}

// --- Asset helpers ---

function makePaddle(faceColor: number, handleColor: number): THREE.Group {
  const group = new THREE.Group();

  const headGeo = new THREE.CylinderGeometry(PADDLE_R, PADDLE_R, PADDLE_T, 32);
  const headMat = new THREE.MeshStandardMaterial({
    color: faceColor,
    roughness: 0.55,
    metalness: 0.05,
  });
  const head = new THREE.Mesh(headGeo, headMat);
  head.rotation.x = Math.PI / 2; // flat face faces +z
  head.castShadow = true;
  group.add(head);

  // White edge ring
  const ringGeo = new THREE.TorusGeometry(PADDLE_R, 0.06, 8, 48);
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xf2f2f2, roughness: 0.4 });
  const ring = new THREE.Mesh(ringGeo, ringMat);
  ring.position.z = PADDLE_T / 2;
  group.add(ring);
  const ringBack = new THREE.Mesh(ringGeo, ringMat);
  ringBack.position.z = -PADDLE_T / 2;
  group.add(ringBack);

  // Handle
  const handleGeo = new THREE.BoxGeometry(
    PADDLE_HANDLE_W,
    PADDLE_HANDLE_H,
    PADDLE_HANDLE_T
  );
  const handleMat = new THREE.MeshStandardMaterial({
    color: handleColor,
    roughness: 0.7,
  });
  const handle = new THREE.Mesh(handleGeo, handleMat);
  handle.position.y = -PADDLE_R - PADDLE_HANDLE_H / 2 + 0.1;
  handle.castShadow = true;
  group.add(handle);

  // Handle wrap (gold band)
  const bandGeo = new THREE.BoxGeometry(
    PADDLE_HANDLE_W * 1.05,
    0.2,
    PADDLE_HANDLE_T * 1.05
  );
  const bandMat = new THREE.MeshStandardMaterial({
    color: 0xc69e3a,
    roughness: 0.5,
    metalness: 0.4,
  });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = handle.position.y + PADDLE_HANDLE_H / 2;
  group.add(band);

  return group;
}

function makeWoodTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#8b5a2b";
  ctx.fillRect(0, 0, 512, 512);
  // Plank stripes
  for (let i = 0; i < 8; i++) {
    const y = i * 64;
    ctx.fillStyle = i % 2 === 0 ? "#7a4a23" : "#965f2f";
    ctx.fillRect(0, y, 512, 64);
    // grain lines
    ctx.strokeStyle = "rgba(60, 30, 10, 0.35)";
    ctx.lineWidth = 1;
    for (let g = 0; g < 6; g++) {
      ctx.beginPath();
      const gy = y + 8 + g * 9 + Math.random() * 3;
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(170, gy + 2, 340, gy - 2, 512, gy + Math.random() * 2);
      ctx.stroke();
    }
    // plank edges
    ctx.fillStyle = "rgba(0, 0, 0, 0.4)";
    ctx.fillRect(0, y, 512, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeTableTopTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  // Aspect of table top: width(x) : length(z). We orient texture so v runs along z.
  c.width = 512;
  c.height = 1024;
  const ctx = c.getContext("2d")!;
  ctx.fillStyle = "#0a6b35";
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle gradient sheen
  const grad = ctx.createLinearGradient(0, 0, 0, c.height);
  grad.addColorStop(0, "rgba(255,255,255,0.05)");
  grad.addColorStop(0.5, "rgba(0,0,0,0.05)");
  grad.addColorStop(1, "rgba(255,255,255,0.05)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, c.width, c.height);

  // White border
  const border = 16;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, c.width, border);
  ctx.fillRect(0, c.height - border, c.width, border);
  ctx.fillRect(0, 0, border, c.height);
  ctx.fillRect(c.width - border, 0, border, c.height);

  // Center line (lengthwise)
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(c.width / 2 - 3, 0, 6, c.height);

  // Net line (across the middle)
  ctx.fillStyle = "rgba(0, 0, 0, 0.25)";
  ctx.fillRect(0, c.height / 2 - 1, c.width, 2);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  return tex;
}

function makeNetTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const ctx = c.getContext("2d")!;
  ctx.clearRect(0, 0, c.width, c.height);
  // Background tint
  ctx.fillStyle = "rgba(40, 25, 10, 0.55)";
  ctx.fillRect(0, 0, c.width, c.height);
  // Grid
  ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
  ctx.lineWidth = 1.5;
  const cols = 32;
  const rows = 8;
  for (let i = 0; i <= cols; i++) {
    const x = (i / cols) * c.width;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, c.height);
    ctx.stroke();
  }
  for (let j = 0; j <= rows; j++) {
    const y = (j / rows) * c.height;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(c.width, y);
    ctx.stroke();
  }
  // Holes (transparency where the mesh is open) — simulate with subtle alpha cutouts
  const img = ctx.getImageData(0, 0, c.width, c.height);
  for (let i = 0; i < img.data.length; i += 4) {
    // make non-line pixels semi-transparent
    if (img.data[i + 3] < 200) {
      img.data[i + 3] = 90;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
