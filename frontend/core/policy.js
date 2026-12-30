export function mergeProduct(base, mine, latest) {
  const merged={},conflicts=[];
  for (const key of ["name","unit","minStock","locationId"]) {
    if (latest[key]!==base[key] && mine[key]!==base[key] && latest[key]!==mine[key]) conflicts.push(key);
    merged[key]=mine[key]===base[key]?latest[key]:mine[key];
  }
  return {merged,conflicts};
}
export function syncDelay(route,idle){
  if(idle>=60000) return 60000;
  if(idle<20000 && ["master","dashboard","inbound","outbound"].includes(route)) return 10000;
  return ["inbound","outbound","purchase"].includes(route)?15000:30000;
}
export function compareVersions(previous,next) {
  return new Set(["stock","product","transaction","purchase","user"].filter(k=>previous?.[k]!==next?.[k]));
}
export function totals(rows=[]) {
  return rows.reduce((result,row)=>{
    for (const key of ["total","items","records"]) result[key]+=Number(row[key]);
    return result;
  },{total:0,items:0,records:0});
}
