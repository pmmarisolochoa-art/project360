/**
 * Casilla "Espacio de Agencia" (auditoría 18-dic-2026 [3]): uno por agencia,
 * desmarcar siempre permitido.
 */
import { build } from 'esbuild';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, join } from 'node:path';

const aqui = dirname(fileURLToPath(import.meta.url));
const out = join(aqui, '.build', 'espacioAgencia.mjs');
await build({ entryPoints: [join(aqui, '../src/utils/espacioAgencia.ts')], bundle: true, format: 'esm', platform: 'neutral', outfile: out, logLevel: 'error' });
const { estadoCasillaAgencia, confirmacionMarcarAgencia } = await import(pathToFileURL(out).href + '?t=' + Date.now());

const agencia = { id: 'AG', name: 'Ikigai (interno)', isAgency: true };
const alejo = { id: 'AL', name: 'Alejo Luengas', isAgency: false };
const otro = { id: 'OT', name: 'Otro cliente' };

let ok = 0, mal = 0;
function caso(nombre, real, esperado) {
  const a = JSON.stringify(real), b = JSON.stringify(esperado);
  if (a === b) { ok++; console.log(`  ✓ ${nombre}`); } else { mal++; console.log(`  ✗ ${nombre}\n      real:     ${a}\n      esperado: ${b}`); }
}

caso('ya hay espacio: un cliente real no se puede marcar', estadoCasillaAgencia(alejo, [agencia, alejo, otro]), { modo: 'bloqueada', espacio: 'Ikigai (interno)' });
caso('cliente sin isAgency definido también queda bloqueado', estadoCasillaAgencia(otro, [agencia, alejo, otro]), { modo: 'bloqueada', espacio: 'Ikigai (interno)' });
caso('el espacio se puede desmarcar', estadoCasillaAgencia(agencia, [agencia, alejo]), { modo: 'desmarcar' });
caso('mal marcado (dos espacios): cada uno se puede desmarcar', estadoCasillaAgencia({ ...alejo, isAgency: true }, [agencia, { ...alejo, isAgency: true }]), { modo: 'desmarcar' });
caso('sin espacio: se puede marcar', estadoCasillaAgencia(alejo, [alejo, otro]), { modo: 'marcar' });
caso('la confirmación nombra al cliente', confirmacionMarcarAgencia('Alejo Luengas').includes('"Alejo Luengas"'), true);

console.log(`\nespacio-agencia: ${ok}/${ok + mal} ok`);
if (mal) process.exit(1);
