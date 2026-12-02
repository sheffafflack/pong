import { useEffect, useRef, useState } from "react";
import { Game, type ScoreSnapshot } from "../game/Game";
const initial: ScoreSnapshot = { player:0, ai:0, state:"serving", message:"Starting autonomous match…", winner:null, muted:false, speed:30, trainingGames:0, learnerWins:0, epsilon:1, matchesPlayed:0, pointsPlayed:0, playerHits:0, aiHits:0, learnerRewards:0, learnerPunishments:0, lastReward:0, averageQ:0, paused:false };
export default function GameCanvas() {
  const containerRef=useRef<HTMLDivElement|null>(null);
  const gameRef=useRef<Game|null>(null);
  const [snapshot,setSnapshot]=useState<ScoreSnapshot>(initial);
  const [menuOpen,setMenuOpen]=useState(true);
  useEffect(()=>{
    if(!containerRef.current)return;
    const game=new Game(containerRef.current,setSnapshot); gameRef.current=game;
    return ()=>{game.dispose();gameRef.current=null};
  },[]);
  return <main className="app-shell"><div ref={containerRef} className="game-shell"><div className="hud">
    <header className="topbar">
      <div className="brand"><span className="brand-mark">🏓</span><div><strong>RALLY LAB</strong><small>AUTONOMOUS TABLE TENNIS</small></div></div>
      <div className="live-pill"><i/> SELF-PLAY ACTIVE</div>
      <div className="top-actions"><button className="control-btn" onClick={()=>{gameRef.current?.togglePause();setMenuOpen(true)}}>MENU</button><button className="mute-btn" onClick={()=>gameRef.current?.toggleMute()}>{snapshot.muted?"SOUND OFF":"SOUND ON"}</button></div>
    </header>
    <section className="scoreboard">
      <div className="agent pro"><span className="agent-dot"/><span className="agent-name">COMPUTER PRO</span><b>{snapshot.player}</b><small>Predictive expert</small></div>
      <div className="score-mid"><span>VS</span><small>FIRST TO 11</small></div>
      <div className="agent learner"><span className="agent-dot"/><span className="agent-name">LEARNING AI</span><b>{snapshot.ai}</b><small>Untrained · random actions</small></div>
    </section>
    {snapshot.message&&snapshot.state!=="playing"&&snapshot.state!=="gameOver"&&<div className="center-message">{snapshot.message}</div>}
    {snapshot.state==="gameOver"&&<div className="game-over-overlay"><div className="result-card"><small>MATCH COMPLETE</small><h1>{snapshot.winner==="ai"?"LEARNING AI WINS":"COMPUTER PRO WINS"}</h1><p>{snapshot.player} — {snapshot.ai}</p><button onClick={()=>gameRef.current?.restart()}>RUN ANOTHER MATCH</button></div></div>}
    <section className="training-panel">
      <div className="panel-heading"><div><small>TRAINING CONTROL</small><strong>Simulation speed</strong></div><b>{snapshot.speed}×</b></div>
      <input aria-label="Simulation speed" type="range" min="1" max="30" step="1" value={snapshot.speed} onChange={e=>gameRef.current?.setSpeed(Number(e.target.value))}/>
      <div className="range-labels"><span>1× REAL TIME</span><span>30× FAST TRAINING</span></div><div className="speed-presets">{[1,2,5,10,20,30].map(v=><button key={v} className={snapshot.speed===v?"selected":""} onClick={()=>gameRef.current?.setSpeed(v)}>{v}×</button>)}</div>
      <div className="stats-row"><div><small>MATCHES PLAYED</small><b>{snapshot.matchesPlayed.toLocaleString()}</b></div><div><small>POINTS PLAYED</small><b>{snapshot.pointsPlayed.toLocaleString()}</b></div><div><small>TRAINING UPDATES</small><b>{snapshot.trainingGames.toLocaleString()}</b></div></div><div className="stats-row secondary-stats"><div><small>PRO HITS</small><b>{snapshot.playerHits.toLocaleString()}</b></div><div><small>AI HITS</small><b>{snapshot.aiHits.toLocaleString()}</b></div><div><small>AI WIN POINTS</small><b>{snapshot.learnerWins.toLocaleString()}</b></div><div><small>EXPLORATION</small><b>{Math.round(snapshot.epsilon*100)}%</b></div></div><div className="stats-row secondary-stats feedback-stats"><div><small>REWARDS +1</small><b className="reward-value">{snapshot.learnerRewards.toLocaleString()}</b></div><div><small>PUNISHMENTS</small><b className="punish-value">{snapshot.learnerPunishments.toLocaleString()}</b></div><div><small>AVERAGE Q</small><b>{snapshot.averageQ.toFixed(3)}</b></div><div><small>LAST FEEDBACK</small><b className={snapshot.lastReward>0?"reward-value":snapshot.lastReward<0?"punish-value":""}>{snapshot.lastReward>0?"+1.00":snapshot.lastReward<0?snapshot.lastReward.toFixed(2):"—"}</b></div></div><div className="feedback-caption">+1 when Learning AI wins a point · −2 for a missed return · +2 for a successful learner hit · shot feedback included</div>
      <div className="manage-actions"><button className="reset-brain" onClick={()=>gameRef.current?.restart()}>NEW MATCH</button><button className="reset-brain danger" onClick={()=>{if(window.confirm("Reset all learning data and session counters?"))gameRef.current?.resetBrain()}}>RESET BRAIN & STATS</button></div>
    </section>
    {menuOpen&&<div className="main-menu"><div className="menu-card"><div className="menu-eyebrow">RALLY LAB / AUTONOMOUS TABLE TENNIS</div><div className="menu-logo">🏓</div><h1>RALLY <span>LAB</span></h1><p className="menu-subtitle">SELF-PLAY TRAINING ARENA · LEARNER STARTS FROM ZERO</p><div className="menu-divider"/><div className="menu-summary"><div><small>COMPLETED MATCHES</small><b>{snapshot.matchesPlayed.toLocaleString()}</b></div><div><small>TRAINING UPDATES</small><b>{snapshot.trainingGames.toLocaleString()}</b></div><div><small>LEARNING AI WINS</small><b>{snapshot.learnerWins.toLocaleString()}</b></div></div><div className="menu-speed-title"><span>SIMULATION SPEED</span><b>{snapshot.speed}×</b></div><div className="speed-presets menu-presets">{[1,2,5,10,20,30].map(v=><button key={v} className={snapshot.speed===v?"selected":""} onClick={()=>gameRef.current?.setSpeed(v)}>{v}×</button>)}</div><button className="start-button" onClick={()=>{gameRef.current?.start();setMenuOpen(false)}}>{snapshot.state==="playing"||snapshot.state==="serving"?"RESUME SESSION":"START SELF-PLAY"}</button><button className="menu-reset" onClick={()=>{if(window.confirm("Reset the Learning AI brain and all counters?"))gameRef.current?.resetBrain()}}>RESET BRAIN & ALL STATS</button><div className="menu-footnote">COMPUTER PRO VS LEARNING AI · FIRST TO 11</div></div></div>}
    <footer className="footer-note">COMPUTER PRO = TRAJECTORY PREDICTION <span>•</span> LEARNING AI = STARTS UNTRAINED · Q-LEARNING</footer>
  </div></div></main>;
}
