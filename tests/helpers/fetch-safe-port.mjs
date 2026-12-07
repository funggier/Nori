import crypto from 'node:crypto';

// Node.js Fetch blocks a fixed list of unsafe ports. On Windows the dynamic
// ephemeral range can start at 1024, so listen(0) may select a forbidden port.
// Test-only helper: choose an unblocked high TCP port without changing the OS.
export async function listenFetchSafe(server,host='127.0.0.1'){
  for(let attempt=0;attempt<80;attempt++){
    const port=crypto.randomInt(20000,62000);
    try{
      await new Promise((resolve,reject)=>{
        const onError=error=>{server.off('listening',onListening);reject(error)};
        const onListening=()=>{server.off('error',onError);resolve()};
        server.once('error',onError);
        server.once('listening',onListening);
        try{server.listen(port,host)}catch(error){
          server.off('error',onError);server.off('listening',onListening);reject(error);
        }
      });
      return port;
    }catch(error){
      if(!['EADDRINUSE','EACCES'].includes(error?.code))throw error;
    }
  }
  throw new Error('Could not reserve a Fetch-compatible TCP port after 80 attempts');
}
