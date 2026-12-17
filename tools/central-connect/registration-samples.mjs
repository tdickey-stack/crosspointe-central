import {normalizeRegistrationContact} from './registration-match.mjs';

// This preview accepts reserved contact details only. No credentials, live
// directory, email or SMS transport can be supplied to the in-memory service.
export function fictionalContact(input) {
  const contact = normalizeRegistrationContact(input);
  if (!contact || !/^[a-z0-9][a-z0-9._+-]*@example\.(com|org|net)$/.test(contact.email) ||
      !/^[2-9]\d{2}55501\d{2}$/.test(contact.phone)) return null;
  return contact;
}

export const samples = [
  ['Full match','Jordan','Taylor','jordan','0101'],
  ['New guest','Alex','Rivera','alex','0103'],
  ['Missing phone','Sam','Brooks','sam','0104'],
  ['Different phone','Jordan','Taylor','jordan','0150'],
  ['Different email','Jordan','Taylor','jordan.new','0101'],
  ['Missing email','Avery','Cruz','avery','0105'],
  ['Recorded nickname','Liz','Miller','elizabeth','0106'],
  ['Different name','Jamie','Chen','jordan','0101'],
  ['Name only','Jordan','Taylor','jt','0182'],
  ['Own email','Riley','Stone','riley.stone','0183'],
  ['Phone only','Quinn','Patel','qp','0101'],
  ['Shared family email','John','Smith','family','0108'],
  ['Conflicting contacts','Jordan','Taylor','jordan','0106'],
  ['Inactive profile','Casey','Lee','casey','0102'],
  ['Child profile','Morgan','Reed','morgan','0111'],
  ['Possible typo','Jordyn','Taylor','jordyn','0190'],
  ['Shares Jordan’s email','Blair','Davis','jordan','0184'],
  ['Inactive, name only','Devon','Price','devon.new','0185'],
].map(([label,firstName,lastName,alias,suffix])=>({
  label,firstName,lastName,email:alias+'@example.com',phone:'615-555-'+suffix,
}));

export function sampleProfiles() {
  const person = (id,firstName,lastName,alias,suffix,extra={}) => ({
    id,firstName,lastName,emails:alias?[alias+'@example.com']:[],
    phones:suffix?['615555'+suffix]:[],status:'active',child:false,...extra,
  });
  return [
    person('p1','Jordan','Taylor','jordan','0101'),
    person('p2','Casey','Lee','casey','0102',{status:'inactive'}),
    person('p3','Sam','Brooks','sam',null,{givenName:'Samuel'}),
    person('p4','Avery','Cruz',null,'0105'),
    person('p5','Elizabeth','Miller','elizabeth','0106',{nickname:'Liz'}),
    person('p6','John','Smith','family','0107'),
    person('p7','Jane','Smith','family','0108'),
    person('p8','Morgan','Reed','morgan','0111',{child:true}),
    person('p9','Drew','Campbell','drew','0112',{
      emails:['drew@example.com','andrew@example.com'], phones:['6155550112','6155550113'],
    }),
    person('p10','Devon','Price','devon','0114',{status:'inactive'}),
  ];
}
