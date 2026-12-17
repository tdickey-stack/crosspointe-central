import {test} from 'node:test';
import assert from 'node:assert/strict';
import {normalizeContact, matchContact} from './guest-match.mjs';
const input = {firstName: ' Anne-Marie ', lastName: " O’Neil ", email: ' A@Example.com ', phone: '+1 (615) 555-1234'};
const contact = normalizeContact(input);
const person = {id:'1', firstName:'Anne-Marie', lastName:'O’Neil', emails:['a@example.com'], phones:['6155551234'], status:'active', child:false};
test('normalizes realistic names and US contact details', () => {
 assert.deepEqual(contact, {firstName:'Anne-Marie',lastName:'O’Neil',email:'a@example.com',phone:'6155551234'});
 for (const phone of ['+4461551234','++16155551234','615+5551234','6155551234+']) assert.equal(normalizeContact({...input,phone}),null);
 for (const value of [{...input, phone:'123'}, {...input,email:'bad'}, {...input,firstName:''}]) assert.equal(normalizeContact(value), null);
});
test('matches only unique full active adult contact', () => {
 assert.deepEqual(matchContact(contact,[person]), {kind:'match',personId:'1'});
 assert.deepEqual(matchContact(contact,[]), {kind:'new'});
 for (const records of [[{...person,status:'inactive'}],[{...person,child:true}],[{...person,phones:[]}],[{...person,emails:[],phones:[]}],[person,{...person,id:'2',firstName:'Other',phones:[]}],[person,{...person,id:'2',firstName:'Other',emails:[]}],[{...person,firstName:'Other'}]]) assert.deepEqual(matchContact(contact,records), {kind:'review'});
});
test('fails closed for incomplete or invalid data', () => {
 for (const records of [null,[{}],[{...person,emails:['A@EXAMPLE.COM']}],[person,person]]) assert.deepEqual(matchContact(contact,records),{kind:'review'});
 assert.deepEqual(matchContact(null,[]),{kind:'review'});
});
