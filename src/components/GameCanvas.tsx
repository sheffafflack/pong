import { useEffect, useRef, useState } from "react";
import { Game, type ScoreSnapshot } from "../game/Game";
const initial: ScoreSnapshot = { player:0, ai:0, state:"serving", message:"Starting autonomous match…", winner:null, muted:false, speed:30, trainingGames:0, learnerWins:0, epsilon:0.28 };
export default function GameCanvas() {
  const containerRef=useRef<HTMLDivElement|null>(null);
  const gameRef=useRef<Game|null>(null);
  const [snapshot,setSnapshot]=useState<ScoreSnapshot>(initial);
  useEffect(()=>{
    if(!containerRef.current)return;
    const game=new Game(containerRef.current,setSnapshot); gameRef.current=game;
    return ()=>{game.dispose();gameRef.current=null};
  },[]);
  return <main className="app-shell"><div ref={containerRef} className="game-shell"><div className="hud">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">🏓</span><div><strong>RALLY LAB</strong><small>AUTONOMOUS TABLE TENNIS</small></div></div>
      <div className="live-pill"><i/> SELF-PLAY ACTIVE</div>
      <button className="mute-btn" onClick={()=>gameRef.current?.toggleMute()}>{snapshot.muted?"SOUND OFF":"SOUND ON"}</button>
    </header>
    <section className="scoreboard">
      <div className="agent pro"><span className="agent-dot"/><span className="agent-name">COMPUTER PRO</span><b>{snapshot.player}</b><small>Predictive expert</small></div>
      <div className="score-mid"><span>VS</span><small>FIRST TO 11</small></div>
      <div className="agent learner"><span className="agent-dot"/><span className="agent-name">LEARNING AI</span><b>{snapshot.ai}</b><small>Reward / punishment</small></div>
    </section>
    {snapshot.message&&snapshot.state!=="playing"&&snapshot.state!=="gameOver"&&<div className="center-message">{snapshot.message}</div>}
    {snapshot.state==="gameOver"&&<div className="game-over-overlay"><div className="result-card"><small>MATCH COMPLETE</small><h1>{snapshot.winner==="ai"?"LEARNING AI WINS":"COMPUTER PRO WINS"}</h1><p>{snapshot.player} — {snapshot.ai}</p><button onClick={()=>gameRef.current?.restart()}>RUN ANOTHER MATCH</button></div></div>}
    <section className="training-panel">
      <div className="panel-heading"><div><small>TRAINING CONTROL</small><strong>Simulation speed</strong></div><b>{snapshot.speed}×</b></div>
      <input aria-label="Simulation speed" type="range" min="1" max="30" step="1" value={snapshot.speed} onChange={e=>gameRef.current?.setSpeed(Number(e.target.value))}/>
      <div className="range-labels"><span>REAL TIME</span><span>30× FAST TRAINING</span></div>
      <div className="stats-row"><div><small>LEARNING UPDATES</small><b>{snapshot.trainingGames.toLocaleString()}</b></div><div><small>REWARDED POINTS</small><b>{snapshot.learnerWins.toLocaleString()}</b></div><div><small>EXPLORATION</small><b>{Math.round(snapshot.epsilon*100)}%</b></div></div>
      <button className="reset-brain" onClick={()=>gameRef.current?.resetBrain()}>RESET LEARNING BRAIN</button>
    </section>
    <footer className="footer-note">COMPUTER PRO = TRAJECTORY PREDICTION <span>•</span> LEARNING AI = Q-LEARNING</footer>
  </div></div></main>;
}
