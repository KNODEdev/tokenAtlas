const FEMTO_PER_TOKEN_SCALE = 9; // USD per 1M tokens -> femto-dollars per token: x 10^15 / 10^6
/**
 * A card rate (USD per 1M tokens) as femto-dollars per token, or null when it has more than nine
 * decimal places and so no exact integer form. The number's shortest round-trip spelling is the
 * rate, as the Codex ledger reads a legacy numeric card.
 */
export function femtoPerToken(rate: number | string): bigint | null {
  const text = typeof rate === "number" ? String(rate) : rate.trim();
  const parsed = /^(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(text);
  if (!parsed) return null;
  const digits = parsed[1]! + (parsed[2] ?? ""), exponent = Number(parsed[3] ?? 0) - (parsed[2]?.length ?? 0) + FEMTO_PER_TOKEN_SCALE;
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 400) return null;
  if (exponent >= 0) return BigInt(digits) * 10n ** BigInt(exponent);
  const divisor = 10n ** BigInt(-exponent), value = BigInt(digits);
  return value % divisor === 0n ? value / divisor : null;
}

/** Exact arithmetic over decimal strings, including Number's scientific serialization.
 * This preserves supplied values; it cannot recover precision lost before serialization. */
function parts(value:string):{coefficient:bigint;scale:number} {
  const match=/^(-?)(\d+)(?:\.(\d+))?(?:e([+-]?\d+))?$/i.exec(value);
  if(!match)throw new Error("Invalid decimal amount");
  const exponent=Number(match[4]??0),fraction=match[3]??"";
  if(!Number.isSafeInteger(exponent)||Math.abs(exponent)>1000||fraction.length>1000)throw new Error("Decimal amount exceeds supported precision");
  const scale=fraction.length-exponent;
  const coefficient=BigInt(`${match[1]}${match[2]}${fraction}`);
  return scale<0?{coefficient:coefficient*10n**BigInt(-scale),scale:0}:{coefficient,scale};
}
function format(coefficient:bigint,scale:number):string {
  if(coefficient===0n)return "0";
  const sign=coefficient<0n?"-":"",digits=(coefficient<0n?-coefficient:coefficient).toString().padStart(scale+1,"0");
  return sign+(scale?`${digits.slice(0,-scale)}.${digits.slice(-scale)}`.replace(/0+$/,"").replace(/\.$/,""):digits);
}
export function addDecimalAmounts(left:string,right:string):string {
  const a=parts(left),b=parts(right),scale=Math.max(a.scale,b.scale);
  return format(a.coefficient*10n**BigInt(scale-a.scale)+b.coefficient*10n**BigInt(scale-b.scale),scale);
}
/** A running exact sum: each value is parsed once and the total formatted once, as chained adds would give it. */
export class DecimalSum {
  private coefficient=0n;
  private scale=0;
  add(value:string):void {
    const next=parts(value);
    if(next.scale>this.scale){this.coefficient*=10n**BigInt(next.scale-this.scale);this.scale=next.scale;}
    this.coefficient+=next.coefficient*10n**BigInt(this.scale-next.scale);
  }
  toString():string { return format(this.coefficient,this.scale); }
}
export function subtractDecimalAmounts(left:string,right:string):string {
  return addDecimalAmounts(left,right.startsWith("-")?right.slice(1):`-${right}`);
}
export function decimalAmount(value:number):string {
  if(!Number.isFinite(value)||value<0)throw new Error("Invalid registered monetary value");
  return addDecimalAmounts("0",String(value));
}
