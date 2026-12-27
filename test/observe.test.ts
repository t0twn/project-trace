import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { openStore, register, scan } from '../src/observe/store.ts'

function fixture(t: import('node:test').TestContext) {
  const base = mkdtempSync(join(tmpdir(),'pt-'))
  const root = join(base,'repo')
  execFileSync('git',['init','-qb','main',root])
  const git = (...args:string[]) => execFileSync('git',['-c','user.name=test','-c','user.email=test@example.org',...args],{cwd:root,encoding:'utf8'}).trim()
  process.env.PROJECT_TRACE_STATE = join(base,'state')
  const db = openStore(root)
  t.after(()=>{db.close(); rmSync(base,{recursive:true,force:true}); delete process.env.PROJECT_TRACE_STATE})
  const commit = (file:string, value:string) => {
    writeFileSync(join(root,file),value)
    git('add',file)
    git('commit','-qm','ordinary work')
    return git('rev-parse','HEAD')
  }
  return {root,db,git,commit}
}

test('M1 ordinary empty checkout requires no scaffold or hooks',t=>{
  const {root,db,commit,git} = fixture(t)
  const repo = register(db,root)
  assert.equal(scan(db,repo).head,null)
  const head = commit('file','v1')
  assert.equal(scan(db,repo).head,head)
  assert.equal(register(db,root).id,repo.id)
  assert.equal(git('status','--porcelain'),'')
  assert.deepEqual(readdirSync(root).sort(),['.git','file'])
  process.env.PROJECT_TRACE_STATE = join(root,'private')
  assert.throws(()=>openStore(root),/outside/)
})

import {timeline} from '../src/observe/store.ts'
test('M2 rewind and repeated transitions survive replay, failures retain last SHA',t=>{
  const {root,db,commit,git}=fixture(t)
  const r=register(db,root)
  const a=commit('a','1')
  scan(db,r)
  const b=commit('b','2')
  scan(db,r); scan(db,r)
  assert.equal(timeline(db,r.id).length,2)
  git('reset','--hard',a)
  scan(db,r)
  assert.equal(timeline(db,r.id)[0].data.removed_from_ref,1)
  git('reset','--hard',b)
  scan(db,r)
  assert.equal(timeline(db,r.id).length,4)
  assert.deepEqual(timeline(db,r.id,2)[0].data.net_paths,['b'])
  git('branch','-m','other')
  assert.equal(scan(db,r).health,'stale')
  assert.equal(scan(db,r).head,b)
})
