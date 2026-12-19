// Left join to the existing tracked appearances only. Null means no complete line.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {gzipSync} from 'node:zlib'
import {createHash} from 'node:crypto'

export const fields=['field_goals_made','field_goals_attempted','three_pointers_made',
  'three_pointers_attempted','free_throws_made','free_throws_attempted']

export function shootingSeason(season, boxes, hashes){
  const file='player_boxscores_'+season.year+'.parquet'
  const rows=[]
  for(const [game,,home,away,,,,,h,a] of season.games){
    for(const [team,lines] of [[home,h],[away,a]]){
      for(const [pid,points] of lines){
        const match=boxes.get(game)?.filter(p=>Number(p.person_id)===pid)??[]
        assert(match.length<=1,'Duplicate player box '+game+'/'+pid)
        const p=match[0]
        if(p){
          assert.equal(p.team_tricode,team,game+'/'+pid)
          assert(p.points!=null && Number(p.points)===points,game+'/'+pid)
        }
        const counts=p && fields.every(k=>p[k]!=null)?fields.map(k=>Number(p[k])):null
        if(counts){
          const [m,a,t,b,f,c]=counts
          assert(counts.every(x=>Number.isSafeInteger(x)&&x>=0) && t<=m && t<=b &&
                 m-t<=a-b && f<=c && 2*m+t+f===points,game+'/'+pid)
        }
        rows.push([game,pid,counts])
      }
    }
  }
  return {year:season.year,file,blob:hashes[file],rows}
}

export function saveShooting(seasons){
  const bytes=gzipSync(JSON.stringify(seasons),{level:9})
  const path='history/shooting.json.gz',temp=path+'.'+process.pid
  fs.writeFileSync(temp,bytes,{flag:'wx'})
  fs.renameSync(temp,path)
  fs.writeFileSync(path+'.sha256',createHash('sha256').update(bytes).digest('hex')+'\n')
}
