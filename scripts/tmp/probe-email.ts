async function main() {
  const key = process.env.EMAIL_PROVIDER_API_KEY?.trim();
  console.log('email configured:', Boolean(key), 'from set:', Boolean(process.env.EMAIL_FROM));
  if (!key) return;
  const response = await fetch('https://api.resend.com/domains', {
    headers: { authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(8000),
  });
  const body = await response.text();
  console.log('status:', response.status, 'body:', body.slice(0, 300));
  process.exit(0);
}
main();
