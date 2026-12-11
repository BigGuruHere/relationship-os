// Stage 8.20.3 — Machine-authenticated registration. No user login cookies,
// participant data, or cross-environment fallback. Disabled unless configured.
import { json } from '@sveltejs/kit';
import { timingSafeEqual } from 'node:crypto';
import type { RequestHandler } from './$types';
import { readDorianDeploymentRegistration, registerDorianDeployment, replaceDorianDeployment, retireDorianDeployment,
  DorianRegistrationConflict } from '$lib/server/integrations/elevenlabs/dorianDeploymentRegistry';

import { foundationDorianWordingAgentIds, previewFoundationDorianWording, syncPublishedFoundationDorianRevision } from '$lib/server/integrations/elevenlabs/dorianControlPlane';

const NO_STORE={'cache-control':'no-store'};
function authorized(header:string|null) {
  const token=process.env.RELISH_DORIAN_DEPLOYMENT_REGISTRATION_TOKEN;
  if (!token || token.length<32 || !header?.startsWith('Bearer ')) return false;
  const a=Buffer.from(header.slice(7)); const b=Buffer.from(token);
  return a.length===b.length && timingSafeEqual(a,b);
}
function gate(header:string|null) {
  if (!process.env.RELISH_DORIAN_DEPLOYMENT_OWNER_USER_ID || !process.env.RELISH_DORIAN_DEPLOYMENT_REGISTRATION_TOKEN)
    return json({error:'REGISTRATION_NOT_CONFIGURED'},{status:503,headers:NO_STORE});
  if (!authorized(header)) return json({error:'UNAUTHORISED'},{status:401,headers:NO_STORE});
  return null;
}
export const GET:RequestHandler=async({request,url})=>{
  const rejected=gate(request.headers.get('authorization'));
  if(rejected)return rejected;
  try {
    const previewAgentId = url.searchParams.get('preview_agent_id');
    if (previewAgentId !== null) {
      const preview = await previewFoundationDorianWording(previewAgentId);
      return preview ? json(preview, { headers: NO_STORE })
        : json({ error: 'AGENT_NOT_CONFIGURED' }, { status: 404, headers: NO_STORE });
    }
    const registration = await readDorianDeploymentRegistration();
    return json({ ...registration, wordingAgentIds: foundationDorianWordingAgentIds() }, { headers: NO_STORE });
  }
  catch(error){console.error('[dorian-registration] status failed',error instanceof Error?error.name:'UNKNOWN');return json({error:'REGISTRATION_UNAVAILABLE'},{status:503,headers:NO_STORE});}
};
export const POST:RequestHandler=async({request})=>{
  const rejected=gate(request.headers.get('authorization'));
  if(rejected)return rejected;
  if(!(request.headers.get('content-type')||'').startsWith('application/json'))
    return json({error:'JSON_REQUIRED'},{status:415,headers:NO_STORE});
  let body:Record<string,unknown>;
  try{const raw=await request.text();if(raw.length>3000)throw Error('size');const v=JSON.parse(raw);if(!v||typeof v!=='object'||Array.isArray(v))throw Error('shape');body=v;}
  catch{return json({error:'INVALID_REQUEST'},{status:400,headers:NO_STORE});}
  const operation = body.operation ?? 'REGISTER';
  if (operation === 'SYNC_PUBLISHED_REVISION') {
    const { environment, agentId, revision } = body;
    if (body.confirm !== operation || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1)
      return json({error:'INVALID_REVISION_REQUEST'}, {status:400,headers:NO_STORE});
    try {
      const result = await syncPublishedFoundationDorianRevision(environment, agentId, revision);
      if (result.status !== 'SYNCED') return json({error:result.error},{status:result.status,headers:NO_STORE});
      return json(result,{headers:NO_STORE});
    } catch (error) {
      console.warn('[dorian-config] Published revision sync failed', { name: error instanceof Error ? error.name : 'UNKNOWN' });
      return json({error:'REVISION_SYNC_UNAVAILABLE'},{status:503,headers:NO_STORE});
    }
  }
  if (!['REGISTER', 'REPLACE', 'RETIRE'].some(value => value === operation))
    return json({error:'INVALID_OPERATION'},{status:400,headers:NO_STORE});
  if(body.confirm !== operation)
    return json({error:'EXPLICIT_CONFIRMATION_REQUIRED'},{status:400,headers:NO_STORE});
  const { environment, agentId } = body;
  try {
    const result = operation === 'RETIRE'
      ? await retireDorianDeployment({ environment, agentId, bindingId: body.bindingId })
      : operation === 'REPLACE'
        ? await replaceDorianDeployment({ environment, agentId, previousBindingId: body.previousBindingId })
        : await registerDorianDeployment({ environment, agentId });
    return json(result, {headers:NO_STORE});
  }
  catch(error){
    const conflict=error instanceof DorianRegistrationConflict;
    if(!conflict) {
      // Never log credentials, request bodies or participant context. The Prisma
      // code is safe to log and makes database failures diagnosable in Railway.
      const code = error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
        ? error.code : null;
      console.error('[dorian-registration] registration failed', {
        name: error instanceof Error ? error.name : 'UNKNOWN',
        code
      });
    }
    return json({error:conflict?'REGISTRATION_CONFLICT':'REGISTRATION_FAILED',
      detail:conflict?error.message:undefined},{status:conflict?409:400,headers:NO_STORE});
  }
};
