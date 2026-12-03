/** POSTで、Originが見ているサイトと違うときだけ true。Originが無いときも違うとみなす。 */
export function isCrossOriginPost(method: string, originHeader: string | null, siteOrigin: string): boolean {
  return method === "POST" && originHeader !== siteOrigin;
}
