'use strict';
const {chromium,webkit}=require('playwright-core'),fs=require('node:fs/promises'),path=require('node:path'),assert=require('node:assert/strict');
const base='http://localhost:43177';
const dist=path.resolve(process.argv[2]);
const output=path.resolve(process.argv[3]);
const mail='fiction-feedback@test.alegria2027.fr';
const browserCases=[['chrome',chromium,{headless:true,executablePath:process.env.PLAYWRIGHT_CHROME_PATH,args:['--no-sandbox']}],['webkit',webkit,{headless:true}]];
const types={'.html':'text/html','.json':'application/json','.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.woff2':'font/woff2'};
const uncertain='Enregistrement non confirmé. Vérifiez la liste des bénévoles avant de réessayer.';
async function visibleInViewport(locator){await locator.waitFor({state:'visible'});return locator.evaluate(el=>{const r=el.getBoundingClientRect();const viewport=window.visualViewport;return r.top>=0&&r.bottom<=viewport.height;});}
async function run([name,driver,launch], viewport){const b=await driver.launch(launch);try{
 const ctx=await b.newContext({isMobile:true,hasTouch:true,viewport,deviceScaleFactor:1,serviceWorkers:'block'});
 let response, seen=0, release;
 await ctx.route('**/*',async r=>{const request=r.request();const u=new URL(request.url());if(u.origin!==base)return r.abort();const p=u.pathname;
 if(p.startsWith('/api/')){
   let json=[];
   if(p==='/api/users/me')json={id:42,email:'fictif@example.invalid',firstName:'Compte',lastName:'Fictif',roles:['ADMIN'],isActive:true};
   if(p==='/api/access/me')json={grants:[{module:'ADMIN',level:'MANAGE',scope:'ALL'}]};
   if(p==='/api/users/admin/volunteers'){
      assert.equal(request.method(),'POST');++seen;assert.equal(typeof request.postDataJSON().createAccount,'boolean');
      if(response==='hang'){await new Promise(res=>release=res);return r.abort().catch(()=>{});}
      if(response==='network')return r.abort('failed');
      if(response==='conflict')return r.fulfill({status:409,json:{message:'Adresse déjà utilisée (simulation).'}});
      const wants=request.postDataJSON().createAccount;
      return r.fulfill({status:201,json:{volunteerId:24,userId:wants?25:null,provisionalPassword:wants?'EXEMPLE-LOCAL-FICTIF':null}});
   }
   return r.fulfill({json});
 }
 const ext=path.extname(p);const f=path.resolve(dist,ext?'.'+p:'./index.html');assert(f.startsWith(dist+'/'));
 try{return await r.fulfill({contentType:types[ext]??(ext?'application/octet-stream':'text/html'),body:await fs.readFile(f)});}catch{return r.fulfill({status:404,body:''});}
 });
 const page=await ctx.newPage();await page.clock.install();await page.goto(base+'/utilisateurs'); const open=page.getByRole('button',{name:'Ajouter un bénévole',exact:true});
 const drawer=page.locator('tui-drawer').filter({hasText:'Ajouter un bénévole'});const button=drawer.locator('button[type=submit]');const alert=drawer.getByRole('alert');const status=drawer.getByRole('status');
 const tap=async()=>{await button.tap({timeout:8000});}; const fill=async(account)=>{await drawer.locator('#nv-prenom').fill('Fictif');await drawer.locator('#nv-nom').fill('Feedback');await drawer.locator('#nv-email').fill(account?mail:'');const box=drawer.getByRole('checkbox',{name:/Créer aussi son compte/});if(await box.isChecked()!==account)await box.tap();};
 await open.tap();await tap();await alert.getByText('Prénom et nom obligatoires.').waitFor();assert.equal(seen,0);
 response='hang';await fill(true);await tap();await status.getByText('Enregistrement en cours…').waitFor();assert(await button.isDisabled());assert(await drawer.getByRole('button',{name:'Annuler'}).isDisabled());assert(await visibleInViewport(status));
 await drawer.screenshot({path:output+'/'+name+'-'+viewport.width+'-attente.png',animations:'disabled'});assert.equal(seen,1);await button.evaluate(x=>x.click());assert.equal(seen,1);
 await page.clock.fastForward(41000);await alert.getByText(uncertain).waitFor();assert(await visibleInViewport(alert));assert(await button.isEnabled());assert.equal(await drawer.locator('#nv-email').inputValue(),mail);assert.equal(seen,1);release();
 await drawer.screenshot({path:output+'/'+name+'-'+viewport.width+'-non-confirme.png',animations:'disabled'});
 response='network';await tap();await alert.getByText(uncertain).waitFor();assert.equal(seen,2);
 response='conflict';await tap();await alert.getByText('Adresse déjà utilisée (simulation).').waitFor();assert.equal(seen,3);
 response='success';await fill(false);await tap();await drawer.waitFor({state:'hidden'});await page.getByRole('status').getByText('Bénévole ajouté.').waitFor();assert.equal(seen,4);
 await open.tap();await fill(true);await tap();await drawer.waitFor({state:'hidden'});await page.getByText('Rôle donné : Animateur.',{exact:false}).waitFor();assert.equal(seen,5);
 console.log(JSON.stringify({engine:name,viewport,cases:['blank-local-no-request','pending-visible-no-duplicate','40s-timeout-visible-values-kept-no-retry','network-loss','409-feedback','success-without-account','success-with-account'],successful:true}));
 }finally{await b.close()}}
fs.mkdir(output,{recursive:true}).then(()=>(async()=>{for(const v of [{width:390,height:844},{width:360,height:667}])for(const b of browserCases)await run(b,v);})()).catch(e=>{console.error(e.stack);process.exitCode=1;});
