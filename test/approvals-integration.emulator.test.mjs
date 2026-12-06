import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {initializeTestEnvironment, assertFails} from '@firebase/rules-unit-testing';
import 'firebase/compat/storage';
import {createApprovalsService} from '../functions/approvals/service.js';
import {createApprovalsAccessService} from '../functions/approvals/access.js';
import {createApprovalsMediaService} from '../functions/approvals/media.js';
import {createApprovalsNotifications} from '../functions/approvals/notifications.js';
import {createApprovalsHandler} from '../functions/approvals/handler.js';
const require = createRequire(new URL('../functions/package.json', import.meta.url));
const admin = require('firebase-admin');
const projectId = 'demo-central-approvals';
if (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_STORAGE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  throw new Error('This integration test requires isolated Firestore, Storage and Auth emulators.');
}
const app = admin.initializeApp({projectId, storageBucket: `${projectId}.appspot.com`}, projectId);
const db = app.firestore();
const bucket = app.storage().bucket();
const auth = app.auth();
const owner = {uid: 'owner',email:'owner@example.com',name:'Creative owner',canCreate:true,isAdmin:false,guest:false};
const bob = {uid:'bob',email:'bob@example.com',name:'Bob',canCreate:false,isAdmin:false,guest:true};
const mail = [];
let service;
let cloudCredentialRequests = 0;
const media = createApprovalsMediaService({firestore:db,bucket,projectId,local:true,
  getAccessToken:async()=>{
    cloudCredentialRequests++;
    throw new Error('Live cloud transcoding is forbidden in tests');
  },
  getSignedReadUrl:async(file)=>`http://localhost:9199/test-private/${encodeURIComponent(file.name)}`,
  resumePending:packageId=>service.resumePending(packageId),
});
service = createApprovalsService({firestore:db,resolveAssets:media.resolveAssets});
const access = createApprovalsAccessService({firestore:db,auth,sendEmail:async message=>mail.push(message)});
const notifications = createApprovalsNotifications({firestore:db,sendEmail:async message=>mail.push(message),createReviewLink:access.issueReviewLink,sendPumble:async()=>{throw new Error('No live Pumble in tests');}});
const command = (action, fields={})=>({action,actionId:randomUUID(),...fields});
let rules;
test.before(async()=>{
  rules=await initializeTestEnvironment({projectId,
    firestore:{rules:await readFile(new URL('../firestore.rules',import.meta.url),'utf8')},
    storage:{rules:await readFile(new URL('../storage.rules',import.meta.url),'utf8')},
  });
});
test.after(async()=>{await rules?.cleanup();await app.delete();});

test('real emulator workflow: private upload, staged send, one-click link auth, versioned review, and automatic mail', async()=>{
  await db.doc('centralAdmin/root/users/owner').set({active:true,email:owner.email,displayName:owner.name,pageAccess:{approvals:'edit'}});
  const source = {title:'Creative Request sample',brief:'Ministry: Students\n\nDesign brief: Winter gathering',formId:'1138857',submissionId:'123',submittedAtMs:Date.now()};
  await service.importSource(source);
  let pkg=(await service.execute(owner,command('createPackage',{title:'Winter gathering',brief:'Review the invitation and graphic.',dueDate:'2027-01-10',sourceId:'pco_1138857_123'}))).package;
  const pixels=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWOoTg4FAAKQATTYFk8ZAAAAAElFTkSuQmCC','base64');
  const upload = await media.createUpload(owner, command('createUpload',{packageId:pkg.id,fileName:'review.png',contentType:'image/png',size:pixels.length}));
  // Exercise the browser SDK and deployed Storage rules, not an Admin upload.
  const browserStorage=rules.authenticatedContext(owner.uid,{email:owner.email,email_verified:true}).storage(`gs://${bucket.name}`);
  const sourceRef=browserStorage.ref(upload.storagePath);
  await sourceRef.put(new Uint8Array(pixels),{contentType:'image/png'});
  await assertFails(sourceRef.getDownloadURL());
  await assertFails(sourceRef.put(new Uint8Array(pixels),{contentType:'image/png'}));
  const completed=await media.completeUpload(owner,command('completeUpload',{packageId:pkg.id,assetId:upload.assetId}));
  assert.equal(completed.asset.status,'ready');
  assert.equal(completed.asset.width,1);
  assert.equal((await db.doc(`centralApprovalPackages/${pkg.id}`).get()).data().uploadReservations[upload.assetId],undefined);
  const aliceReviewer={name:'Alice',email:'alice@example.com'};
  pkg=(await service.execute(owner,command('saveItem',{packageId:pkg.id,title:'Graphic',type:'image',reviewers:[aliceReviewer],content:{assetIds:[upload.assetId]}}))).package;
  const graphic=pkg.items[0];
  pkg=(await service.execute(owner,command('saveItem',{packageId:pkg.id,title:'Invitation',type:'copy',reviewers:[aliceReviewer,{name:'Bob',email:bob.email}],content:{text:'Join us for the winter gathering.'}}))).package;
  const copy=pkg.items.find(i=>i.type==='copy');
  const pendingGuest={uid:'not-yet-verified',email:aliceReviewer.email,name:'Alice',guest:true};
  await assert.rejects(service.get(pendingGuest,pkg.id),{status:403});
  assert.equal((await db.collection('centralApprovalEvents').get()).size,0);
  pkg=(await service.execute(owner,command('sendItems',{packageId:pkg.id,itemIds:[graphic.id]}))).package;
  await notifications.drain();
  assert.equal(mail.length,1);
  assert.match(mail[0].subject,/Approval requested/);
  assert.equal(mail[0].to,aliceReviewer.email);
  assert.doesNotMatch(mail[0].text,/Invitation/);
  const url = new URL(mail[0].text.match(/https:\/\/\S+/)[0]);
  const token = new URLSearchParams(url.hash.slice(1)).get('review');
  assert.match(token, /^[a-f0-9]{64}$/);
  const {customToken}=await access.exchangeLink({packageId:pkg.id,token},'127.0.0.5');
  // A scanner or another browser opening the email must not consume the link.
  assert.ok((await access.exchangeLink({packageId:pkg.id,token},'127.0.0.6')).customToken);
  const signIn=await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithCustomToken?key=fake-api-key`,{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({token:customToken,returnSecureToken:true}),
  });
  const signed=await signIn.json();
  assert.equal(signIn.status,200,JSON.stringify(signed));
  assert.equal((await auth.verifyIdToken(signed.idToken,true)).approvalsGuest,true);
  const alice=await access.verifyRequest({headers:{authorization:`Bearer ${signed.idToken}`}});
  assert.equal(alice.email,aliceReviewer.email);
  assert.equal(alice.canCreate,false);
  assert.equal(alice.guest,true);
  assert.equal(alice.guestPackageId,pkg.id);
  assert.equal((await db.doc(`centralAdmin/root/users/${alice.uid}`).get()).exists,false);
  let view=(await service.get(alice,pkg.id)).package;
  assert.equal(view.items.length,1);
  assert.ok(view.items[0].versions[0].assets[0].url.includes('test-private'));
  assert.equal(view.source.brief,source.brief);
  let other=(await service.execute(owner,command('createPackage',{title:'Another assigned review',brief:'Separate package.',dueDate:''}))).package;
  other=(await service.execute(owner,command('saveItem',{packageId:other.id,title:'Other copy',type:'copy',reviewers:[aliceReviewer],content:{text:'Different request.'}}))).package;
  await service.execute(owner,command('sendItems',{packageId:other.id,itemIds:other.items.map(item=>item.id)}));
  await assert.rejects(service.get(alice,other.id),{status:403});
  await assert.rejects(access.exchangeLink({packageId:other.id,token},'127.0.0.5'),{status:403});
  assert.deepEqual((await service.list(alice)).packages.map(entry=>entry.id),[pkg.id]);
  pkg=(await service.execute(owner,command('sendItems',{packageId:pkg.id,itemIds:[copy.id]}))).package;
  await notifications.drain();
  view=(await service.get(alice,pkg.id)).package;
  assert.equal(view.items.length,2);
  assert.equal((await service.get(bob,pkg.id)).package.items.length,1);
  await service.execute(alice,command('comment',{packageId:pkg.id,itemId:graphic.id,version:1,text:'Please brighten this corner.',anchor:{kind:'pin',assetId:upload.assetId,page:1,x:.2,y:.4}}));
  await service.execute(alice,command('submitReview',{packageId:pkg.id,reviews:[{itemId:graphic.id,version:1,decision:'changes_requested',summary:'Adjust brightness.'},{itemId:copy.id,version:1,decision:'approved',summary:''}]}));
  await service.execute(bob,command('submitReview',{packageId:pkg.id,reviews:[{itemId:copy.id,version:1,decision:'approved',summary:''}]}));
  pkg=(await service.get(owner,pkg.id)).package;
  assert.equal(pkg.status,'changes_requested');
  assert.equal(pkg.items.find(i=>i.id===copy.id).status,'approved');
  pkg=(await service.execute(owner,command('saveItem',{packageId:pkg.id,itemId:graphic.id,title:'Graphic revised',type:'image',reviewers:[aliceReviewer],content:{assetIds:[upload.assetId]}}))).package;
  await assert.rejects(service.execute(alice,command('submitReview',{packageId:pkg.id,reviews:[{itemId:graphic.id,version:1,decision:'approved'}]})),{status:409});
  assert.equal((await service.get(alice,pkg.id)).package.items.find(i=>i.id===graphic.id).currentVersion,1);
  pkg=(await service.execute(owner,command('sendItems',{packageId:pkg.id,itemIds:[graphic.id]}))).package;
  await service.execute(alice,command('submitReview',{packageId:pkg.id,reviews:[{itemId:graphic.id,version:2,decision:'approved',summary:'Looks good.'}]}));
  pkg=(await service.get(owner,pkg.id)).package;
  assert.equal(pkg.status,'approved');
  assert.equal(pkg.purgeAfterMs-pkg.closedAtMs,30*86400000);
  assert.equal(pkg.items.find(i=>i.id===graphic.id).comments[0].version,1);
  await notifications.drain();
  assert.ok(mail.some(message=>message.to===owner.email&&/Approval complete/.test(message.subject)));
  const handler=createApprovalsHandler({service,access,media,notifications,firestore:db});
  let response;
  const res={set(){return this;},status(status){this.statusCode=status;return this;},json(value){response={status:this.statusCode,...value};}};
  await handler({method:'GET',path:'/api/approvals',headers:{authorization:`Bearer ${signed.idToken}`},query:{packageId:pkg.id}},res);
  assert.equal(response.status,200);
  assert.equal(response.canManage,false);
  assert.equal(response.package.deliveryIssues,undefined);
  const signal=(await db.doc(`centralApprovalSignals/${pkg.id}`).get()).data();
  assert.deepEqual(Object.keys(signal).sort(),['revision','updatedAtMs']);
});

test('real emulator video processing copies efficient MP4 privately, deletes the source, and releases a staged send', async()=>{
  const bytes=await readFile(new URL('../public/approvals-preview.mp4',import.meta.url));
  const {package:pkg}=await service.execute(owner,command('createPackage',{title:'Winter event video',brief:'Review the teaser.',dueDate:''}));
  const upload=await media.createUpload(owner,command('createUpload',{
    packageId:pkg.id,fileName:'teaser.mp4',contentType:'video/mp4',size:bytes.length,
  }));
  const source=bucket.file(upload.storagePath);
  // Mirror Firebase SDK uploads that have a generated download token on the source.
  await source.save(bytes,{metadata:{contentType:'video/mp4',metadata:{firebaseStorageDownloadTokens:randomUUID()}}});
  const {asset}=await media.completeUpload(owner,command('completeUpload',{packageId:pkg.id,assetId:upload.assetId}));
  assert.equal(asset.status,'processing');
  assert.equal(asset.url,'');
  assert.deepEqual([asset.width,asset.height,asset.duration],[640,360,12]);

  const saved=await service.execute(owner,command('saveItem',{
    packageId:pkg.id,title:'Teaser',type:'video',reviewers:[{email:bob.email,name:bob.name}],content:{assetIds:[upload.assetId]},
  }));
  const itemId=saved.package.items[0].id;
  const staged=await service.execute(owner,command('sendItems',{packageId:pkg.id,itemIds:[itemId]}));
  assert.equal(staged.package.items[0].sendRequested,true);
  await assert.rejects(service.get(bob,pkg.id),{status:403});

  await media.processPending();
  assert.equal(cloudCredentialRequests,0);
  const review=(await service.get(bob,pkg.id)).package.items[0].versions[0].assets[0];
  assert.equal(review.status,'ready');
  assert.equal(review.contentType,'video/mp4');
  assert.match(review.url,/test-private/);
  assert.equal('storagePath' in review,false);

  const outputPath=upload.storagePath.replace(/source\.mp4$/,'review-1/review.mp4');
  const output=bucket.file(outputPath);
  const [copied]=await output.download();
  assert.deepEqual(copied,bytes);
  const [metadata]=await output.getMetadata();
  assert.ok(!metadata.metadata?.firebaseStorageDownloadTokens);
  assert.equal((await source.exists())[0],false);
  const anonymous=await fetch(`http://${process.env.FIREBASE_STORAGE_EMULATOR_HOST}/v0/b/${bucket.name}/o/${encodeURIComponent(outputPath)}?alt=media`);
  assert.equal(anonymous.status,403);
});
