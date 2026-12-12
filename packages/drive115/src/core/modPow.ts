/** 登录与下载协议均只使用 RSA 公钥运算。 */
export function modPow(base: bigint, exponent: bigint, modulus: bigint): bigint {
  let result = 1n
  while (exponent > 0n) {
    if (exponent & 1n)
      result = result * base % modulus
    base = base * base % modulus
    exponent >>= 1n
  }
  return result
}
