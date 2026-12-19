// Compile factual game records. No credentials, live board access or contest actions.
import {fields, shootingSeason, saveShooting} from './shooting.mjs'
import {parquetReadObjects} from 'hyparquet'
import {zstdDecompressSync, gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'
import fs from 'node:fs'
import assert from 'node:assert/strict'

const root='https://raw.githubusercontent.com/sportsdataverse/hoopR-nba-stats-data/1a1c543ec7270ddf8965ccb2e63cb50f776a29a4/nba_stats/'
const hashes=JSON.parse(fs.readFileSync('inputs/sources.json'))
for(const dir of ['cache','history']) fs.mkdirSync(dir,{recursive:true})
async function read(folder, year, stem=folder, columns=undefined){
  const name=stem+'_'+year+'.parquet', path='cache/'+name
  const valid=b=>createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex')===hashes[name]
  if(!fs.existsSync(path)||!valid(fs.readFileSync(path))){
    const res=await fetch(root+folder+'/parquet/'+name)
    if(!res.ok) throw Error(name+' '+res.status)
    const b=Buffer.from(await res.arrayBuffer())
    assert(valid(b),name+' source revision changed')
    if(process.env.KEEP_CACHE) fs.writeFileSync(path,b)
    else return decode(b,columns)
  }
  return decode(fs.readFileSync(path),columns)
}
function decode(b,columns){
  return parquetReadObjects({file:Uint8Array.from(b).buffer, columns,
    compressors:{ZSTD:b=>new Uint8Array(zstdDecompressSync(b))}})
}
function seconds(clock){
  if(!clock) return 0
  if(/^\d+$/.test(clock)) return Number(clock)*60 // 0020300778 lists only whole minutes
  assert(/^\d+:\d{2}(\.\d+)?$/.test(clock),clock)
  const [m,s]=clock.split(':').map(Number)
  return m*60+s
}
const poss=t=>Number(t.field_goals_attempted-t.rebounds_offensive+t.turnovers)+0.44*Number(t.free_throws_attempted)
const sides=['home','away']
async function season(year){
  const schedule=await read('schedules',year,'nba_schedule')
  const dates=new Map(schedule.filter(g=>/^00[24]/.test(g.game_id)).map(g=>[g.game_id,g]))
  const ratings=new Map((await read('team_season_stats',year)).filter(t=>t.season_type==='regular-season'
    &&t.measure_type==='advanced'&&t.per_mode==='pergame').map(t=>[t.team_id,t.def_rating]))
  const teams=Map.groupBy((await read('team_boxscores',year)).filter(t=>dates.has(t.game_id)),t=>t.game_id)
  const players=Map.groupBy(await read('player_boxscores',year,'player_boxscores',
    ['game_id','person_id','first_name','family_name','team_id','minutes','points','comment','team_tricode',...fields]),p=>p.game_id)
  const last=new Map()
  {
    const lineups=await read('game_lineups',year,'nba_lineups')
    for(const l of lineups){
      const prev=last.get(l.game_id)
      if(!prev||l.period>prev.period||l.period===prev.period&&l.action_number>=prev.action_number) last.set(l.game_id,l)
    }
  }
  const games=[], names={}, counts={dnp:0,zero:0,played:0,closing:0,missing:0}
  const issues=[]
  for(const [id,s] of dates){
    const rows=teams.get(id), ps=players.get(id)
    if(!rows||!ps){assert(!s.home_pts&&!s.away_pts,id+' missing final box');issues.push([id,'unscored schedule row']);continue}
    assert.equal(rows.length,2)
    const [home,away]=sides.map(side=>rows.find(r=>r.side===side))
    const length=seconds(home.minutes)/300
    assert(length>=48 && length===seconds(away.minutes)/300, id+' '+home.minutes+' '+away.minutes)
    const pace=Number(((poss(home)+poss(away))*24/length).toFixed(6))
    const l=last.get(id)
    const game=[id,s.game_date,home.team_tricode,away.team_tricode,length,pace,ratings.get(home.team_id),ratings.get(away.team_id)]
    assert(game[6]&&game[7],id+' missing rating')
    for(const [idx,team] of [home,away].entries()){
      const side=sides[idx], roster=ps.filter(p=>p.team_id===team.team_id)
      const closing=Array.from({length:5},(_,i)=>Number(l?.[side+'_player_'+(i+1)]))
      const good=l&&Number(l.period)===4+(length-48)/5&&new Set(closing).size===5&&
        closing.every(pid=>roster.some(p=>Number(p.person_id)===pid&&seconds(p.minutes)>0))
      if(!good)counts.missing++
      let total=0
      const lines=[]
      for(const p of roster){
        const secs=seconds(p.minutes)
        if(!p.minutes){counts.dnp++;assert(!Number(p.points),id+' points without time');continue}
        if(!secs) counts.zero++
        const pid=Number(p.person_id)
        names[pid]=(p.first_name+' '+p.family_name).trim()
        assert(p.points!=null&&secs<=length*60,id+' '+p.minutes)
        total+=Number(p.points)
        counts.played++
        const end=good?Number(closing.includes(pid)):null
        counts.closing+=end||0
        lines.push([pid,Number(p.points),secs,end])
      }
      if(total!==Number(team.points)||total!==Number(s[side+'_pts']))issues.push([id,side,total,Number(team.points),Number(s[side+'_pts'])])
      assert.equal(new Set(lines.map(p=>p[0])).size,lines.length)
      game.push(lines)
    }
    games.push(game)
  }
  console.log(year,games.length,counts,issues.length,issues.slice(0,3))
  const snapshot=subset({year,counts,issues,names,games})
  shooting.push(shootingSeason(snapshot,players,hashes))
  return snapshot
}

// League-wide inputs are needed to validate team totals. Keep only roster lines.
const active=JSON.parse(fs.readFileSync('inputs/roster.json'))
function subset(source){
  const {year,issues}=source, era=Math.floor((year-1)/5)*5
  const chosen=new Map(active.filter(r=>r.era===era).map(r=>[r.player_id,r.name]))
  const games=[], names={}, counts={played:0,zero:0,closing:0,missing:0}
  for(const game of source.games){
    const sides=game.slice(8).map(lines=>lines.filter(row=>chosen.has(row[0])))
    if(!sides[0].length&&!sides[1].length) continue
    for(const [pid,,secs,end] of sides.flat()){
      names[pid]=chosen.get(pid)
      counts.played++
      if(!secs) counts.zero++
      if(end==null) counts.missing++
      if(end===1) counts.closing++
    }
    games.push([...game.slice(0,8),...sides])
  }
  return {year,counts,issues,names,games}
}
const selected=[], shooting=[]
const requested=new Set(active.map(p=>p.player_id+'/'+p.era))
assert.equal(requested.size,active.length,'Duplicate player-era in roster')
const found=new Set()
for(let year=2001;year<=2025;year++){
  const snapshot=await season(year)
  assert(snapshot.issues.every(issue=>issue[1]==='unscored schedule row'),year+' inconsistent final team scores')
  for(const id of Object.keys(snapshot.names))found.add(id+'/'+(Math.floor((year-1)/5)*5))
  selected.push(snapshot)
}
assert.deepEqual(found,requested,'Missing player-era in source data')
const temp='history/.roster-'+process.pid+'.tmp'
fs.writeFileSync(temp,gzipSync(JSON.stringify(selected),{level:9}),{flag:'wx'})
fs.renameSync(temp,'history/roster.json.gz')
saveShooting(shooting)
