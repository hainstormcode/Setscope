'use strict';
const {DatabaseSync}=require('node:sqlite');
const {isBackup}=require('./als.cjs');
class Catalog {
  constructor(file) {
    this.db=new DatabaseSync(file);
    this.db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE IF NOT EXISTS sets (file TEXT PRIMARY KEY, meta TEXT NOT NULL, favorite INTEGER DEFAULT 0, opened REAL);
      CREATE TABLE IF NOT EXISTS excluded (file TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS options (key TEXT PRIMARY KEY,value TEXT);`);
    this.put=this.db.prepare('INSERT INTO sets(file,meta) VALUES(?,?) ON CONFLICT(file) DO UPDATE SET meta=excluded.meta');
    this.drop=this.db.prepare('DELETE FROM sets WHERE file=?');
    this.mark=this.db.prepare('UPDATE sets SET favorite=? WHERE file=?');
    this.touch=this.db.prepare('UPDATE sets SET opened=? WHERE file=?');
    this.known=this.db.prepare('SELECT 1 FROM sets WHERE file=? AND file NOT IN (SELECT file FROM excluded)');
    this.hide=this.db.prepare('INSERT OR IGNORE INTO excluded VALUES(?)');
    this.history=this.db.prepare('SELECT favorite,opened FROM sets WHERE file=?');
    this.restore=this.db.prepare('DELETE FROM excluded WHERE file=?');
  }
  excluded(){
    return this.db.prepare('SELECT file FROM excluded').all().map(r=>r.file);
  }
  rows(){
    return this.db.prepare('SELECT * FROM sets WHERE file NOT IN (SELECT file FROM excluded)').all().map(r=>{
      const row={...JSON.parse(r.meta),favorite:!!r.favorite,opened:r.opened};
      if(isBackup(r.file))row.backup=true;
      return row;
    });
  }
  option(key,value) {
    if(value!==undefined)this.db.prepare('INSERT OR REPLACE INTO options VALUES(?,?)').run(key,JSON.stringify(value));
    return JSON.parse(this.db.prepare('SELECT value FROM options WHERE key=?').get(key)?.value||'null');
  }
  batch(rows,lost,restore=false){
    this.db.exec('BEGIN');
    try{
      for(const row of rows){
        this.put.run(row.file,JSON.stringify(row));
        if(restore && this.restore.run(row.file).changes){
          const prior=this.history.get(row.file);
          Object.assign(row,{favorite:!!prior.favorite,opened:prior.opened});
        }
      }
      for(const file of lost)this.drop.run(file);
      this.db.exec('COMMIT');
    }catch(e){this.db.exec('ROLLBACK');throw e;}
  }
}
module.exports=Catalog;
