export function mergeProduct(base, mine, latest) {
  const merged={},conflicts=[];
  for (const key of ["name","unit","minStock","locationId"]) {
    if (latest[key]!==base[key] && mine[key]!==base[key] && latest[key]!==mine[key]) conflicts.push(key);
    merged[key]=mine[key]===base[key]?latest[key]:mine[key];
  }
  return {merged,conflicts};
}
export function syncDelay(route,idle){
  return idle>=60000?60000:["inbound","outbound","purchase"].includes(route)?15000:30000;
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
