import fs from 'node:fs';
import path from 'node:path';
import net from 'node:net';
import {randomBytes,generateKeyPairSync,sign} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {isPrivateTlsHost} from '../src/core/lan-https.js';
// Small DER encoder for the two X.509 certificate profiles below. Signing uses
// native Node crypto; no dependency on global OpenSSL or Windows trust tools.
const der=(tag,...value)=>{const b=Buffer.concat(value.map(v=>Buffer.from(v)));let n=b.length;
 let length=n<128?Buffer.from([n]):(()=>{const x=[];while(n){x.unshift(n&255);n>>>=8;}return Buffer.from([128+x.length,...x]);})();return Buffer.concat([Buffer.from([tag]),length,b]);};
const seq=(...x)=>der(0x30,...x), set=(...x)=>der(0x31,...x);
const oid=s=>{const a=s.split('.').map(Number), values=[a[0]*40+a[1],...a.slice(2)], out=[];for(let n of values){const v=[n&127];while((n>>>=7))v.unshift((n&127)|128);out.push(...v);}return der(6,out);};
const int=b=>{b=Buffer.from(b);return der(2,b[0]&128?Buffer.concat([Buffer.from([0]),b]):b);};
const bool=()=>der(1,[255]), utf=s=>der(12,Buffer.from(s)), oct=b=>der(4,b), bit=(b,unused=0)=>der(3,[unused],b);
const time=d=>der(23,Buffer.from(d.toISOString().replace(/^20|[-:]/g,'').replace(/\.\d+Z$/,'Z').replace('T','')));
const name=cn=>seq(set(seq(oid('2.5.4.3'),utf(cn))));
const algorithm=seq(oid('1.2.840.113549.1.1.11'),der(5,[]));
const extension=(id,value,critical=false)=>seq(oid(id),...(critical?[bool()]:[]),oct(value));
const certPem=b=>'-----BEGIN CERTIFICATE-----\n'+b.toString('base64').match(/.{1,64}/g).join('\n')+'\n-----END CERTIFICATE-----\n';
const makeKeys=()=>generateKeyPairSync('rsa',{modulusLength:2048,publicKeyEncoding:{type:'spki',format:'der'},privateKeyEncoding:{type:'pkcs8',format:'pem'}});
function generalName(host){
 if(net.isIP(host)===4)return der(0x87,host.split('.').map(Number));
 if(host==='::1')return der(0x87,[...Array(15).fill(0),1]);
 return der(0x82,Buffer.from(host));
}
function certificate({issuer,subject,publicKey,signingKey,ca,hosts=[]}){
 const serial=randomBytes(16);serial[0]&=127;serial[0]|=1;
 const from=new Date(Date.now()-86400000),until=new Date(Date.now()+(ca?3650:365)*86400000);
 const ext=[extension('2.5.29.19',ca?seq(bool(),int([0])):seq(),true),
  extension('2.5.29.15',ca?bit([6],1):bit([160],5),true)];
 if(!ca)ext.push(extension('2.5.29.37',seq(oid('1.3.6.1.5.5.7.3.1'))),extension('2.5.29.17',seq(...hosts.map(generalName))));
 const body=seq(der(0xa0,int([2])),int(serial),algorithm,name(issuer),seq(time(from),time(until)),name(subject),publicKey,der(0xa3,seq(...ext)));
 return certPem(seq(body,algorithm,bit(sign('sha256',body,signingKey))));
}
export async function generateLanCertificate({outputDir,host,hostname,prepared=false}){
 if(!isPrivateTlsHost(host))throw new Error('Use a specific private IPv4 address or localhost to generate a certificate.');
 if(hostname && (!/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*$/i.test(hostname) || net.isIP(hostname) || (hostname.includes('.') && !/\.(?:local|lan|home\.arpa)$/i.test(hostname))))throw new Error('Invalid local DNS hostname. Use a local host name, .local, .lan or .home.arpa.');
 if(prepared){if(!fs.lstatSync(outputDir).isDirectory()||fs.readdirSync(outputDir).length)throw new Error('Prepared TLS output directory is not empty.');}
 else {
  if(fs.existsSync(outputDir))throw new Error('TLS output directory already exists; no certificates or keys were overwritten.');
  fs.mkdirSync(path.dirname(outputDir),{recursive:true});
  fs.mkdirSync(outputDir,{mode:0o700});
 }
 try{
  const root=makeKeys(),leaf=makeKeys();
  const issuer='Nori Local CA '+randomBytes(6).toString('hex');
  const ca=certificate({issuer,subject:issuer,publicKey:root.publicKey,signingKey:root.privateKey,ca:true});
  const server=certificate({issuer,subject:host,publicKey:leaf.publicKey,signingKey:root.privateKey,ca:false,hosts:[host,...(hostname?[hostname]:[])]});
  // Do not persist the CA private key: this CA authorizes only the generated leaf.
  fs.writeFileSync(path.join(outputDir,'ca.pem'),ca,{flag:'wx'});
  fs.writeFileSync(path.join(outputDir,'server.pem'),server,{flag:'wx'});
  fs.writeFileSync(path.join(outputDir,'server-key.pem'),leaf.privateKey,{flag:'wx',mode:0o600});
 }catch(error){fs.rmSync(outputDir,{recursive:true,force:true});throw error;}
}
if(process.argv[1] && path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);const prepared=args.includes('--prepared');
 const [host,hostname]=args.filter(v=>v!=='--prepared');
 const outputDir=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../Data/TLS');
 try{if(process.platform==='win32'&&!prepared)throw new Error('Use UtilityScripts/Generate-Nori-LAN-Certificate.cmd to protect private keys with Windows ACL before generation.');
 await generateLanCertificate({outputDir,host,hostname,prepared});
 console.log('Generated TLS files: '+outputDir+'\nImport ca.pem manually into the trusted root certificate store on each client. Never share server-key.pem. Configure Local.cmd and restart Nori.');
 }catch(error){console.error(error.message);process.exitCode=1;}
}
