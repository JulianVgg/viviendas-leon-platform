/** Development-only utility. Read-only by default; never run from a deployment. */
import 'dotenv/config'
import pg from 'pg'
import { createInterface } from 'node:readline/promises'
import { execFileSync } from 'node:child_process'
const { Client } = pg
const tables = ['fin_comprobante','fin_informe_mensual','fin_movimiento','fin_subcuenta','fin_cuenta']
const execute=process.argv.includes('--execute')
const local=new Set(['localhost','127.0.0.1','[::1]','::1'])
// Docker Desktop can expose a local PostgreSQL container through localhost
// while PostgreSQL sees the bridge IP and gateway. Verify the actual container,
// published port and local Docker engine; a private IP alone is not proof.
function verifiedLocalDocker(url, server) {
  if (!process.argv.includes('--docker-local')) return false
  if (process.env.DOCKER_HOST || process.env.DOCKER_TLS_VERIFY || process.env.DOCKER_CERT_PATH) return false
  const port = url.port || '5432'
  const ip = value => String(value ?? '').split('/')[0]
  if (server.db !== decodeURIComponent(url.pathname.slice(1))) return false
  const docker = args => execFileSync('docker', args, { encoding: 'utf8', timeout: 10000, windowsHide: true, stdio: ['ignore','pipe','pipe'] }).trim()
  try {
    const context = docker(['context','show'])
    const [config] = JSON.parse(docker(['context','inspect',context]))
    const endpoint = config?.Endpoints?.docker?.Host ?? ''
    if (!endpoint.startsWith('npipe:////./pipe/') && !endpoint.startsWith('unix:///')) return false
    const args = ['--context',context]
    const ids = docker([...args,'ps','-q','--filter',`publish=${port}`]).split(/\s+/).filter(Boolean)
    if (!ids.length) return false
    const containers = JSON.parse(docker([...args,'inspect',...ids]))
    const matches = containers.filter(c => c.State?.Running &&
      (c.NetworkSettings?.Ports?.['5432/tcp'] ?? []).some(p => p.HostPort === port && ['127.0.0.1','0.0.0.0','::','::1',''].includes(p.HostIp)) &&
      Object.values(c.NetworkSettings?.Networks ?? {}).some(n => n.IPAddress && n.Gateway && n.IPAddress === ip(server.ip) && n.Gateway === ip(server.client_ip)))
    if (matches.length !== 1) return false
    console.log(`Contenedor PostgreSQL local verificado: ${matches[0].Name} · Contexto Docker: ${context}`)
    return true
  } catch { return false }
}
async function main(){
  if(process.env.NODE_ENV==='production'||process.env.RAILWAY_ENVIRONMENT||process.env.RAILWAY_PROJECT_ID)throw Error('Reinicio prohibido en producción/Railway.')
  if(!process.env.DATABASE_URL)throw Error('DATABASE_URL no está configurada. Ejecuta desde apps/api.')
  const url=new URL(process.env.DATABASE_URL)
  if(!['postgresql:','postgres:'].includes(url.protocol)||!local.has(url.hostname)||url.searchParams.has('host')||url.searchParams.has('hostaddr')||url.searchParams.has('service'))throw Error('Solo se permite una conexión directa a PostgreSQL local (localhost o 127.0.0.1).')
  const client=new Client({connectionString:process.env.DATABASE_URL})
  await client.connect()
  let begun=false
  try{
    const {rows:[server]}=await client.query('SELECT current_database() AS db, inet_server_addr()::text AS ip, inet_client_addr()::text AS client_ip, current_user AS role')
    if(!server||(!['127.0.0.1','::1','127.0.0.1/32','::1/128'].includes(server.ip)&&!verifiedLocalDocker(url,server)))throw Error('El servidor no confirmó una dirección local. Para Docker local usa --docker-local; el contenedor y su puerto deben coincidir. No se borró nada.')
    console.log(`Base local: ${server.db} · Servidor: ${server.ip} · Rol: ${server.role}`)
    async function counts(){const result={};for(const table of tables)result[table]=(await client.query(`SELECT count(*)::int AS n FROM public.${table}`)).rows[0].n;return result}
    console.table(await counts())
    if(!execute){console.log('Simulación. No se eliminó ningún registro. Usa --execute después de respaldar la base local.');return}
    if(!process.stdin.isTTY)throw Error('Se requiere una terminal interactiva para confirmar el borrado.')
    const rl=createInterface({input:process.stdin,output:process.stdout})
    let answer;try{answer=await rl.question(`Se eliminarán TODAS las cuentas y movimientos financieros de ${server.db}, incluyendo comprobantes y borradores. Escribe exactamente BORRAR FINANZAS ${server.db}: `)}finally{rl.close()}
    if(answer!==`BORRAR FINANZAS ${server.db}`){console.log('Cancelado. No se eliminó nada.');return}
    await client.query('BEGIN');begun=true
    await client.query('SET LOCAL lock_timeout = \'5s\'')
    await client.query(`LOCK TABLE ${tables.map(t=>`public.${t}`).join(', ')} IN ACCESS EXCLUSIVE MODE`)
    console.log('Registros eliminados:')
    for(const table of tables){const r=await client.query(`DELETE FROM public.${table}`);console.log(`${table}: ${r.rowCount}`)}
    const after=await counts()
    if(Object.values(after).some(n=>n!==0))throw Error('No se pudo completar el reinicio.')
    await client.query('COMMIT');begun=false
    console.table(after)
    console.log('Finanzas sin datos operativos. Se conservaron los catálogos, usuarios, permisos, bitácoras, secuencias y otros módulos.')
  }catch(error){if(begun)await client.query('ROLLBACK');throw error}finally{await client.end()}
}
main().catch(error=>{console.error(error.message);process.exitCode=1})
