// Timers for the panel tests. They run only when a test moves the clock.
module.exports=()=>{
  let now=0,last=0;
  const due=new Map();
  return {
    setTimeout(run,ms){due.set(++last,{run,at:now+ms});return last;},
    clearTimeout(id){due.delete(id);},
    tick(ms){now+=ms;for(const [id,{run,at}] of [...due])if(at<=now&&due.delete(id))run();},
  };
};
