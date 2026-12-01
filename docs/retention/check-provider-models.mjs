// Run with server environment injected by `vercel env run`; never print secrets.
const checks = [
  {
    provider: 'glm',
    url: 'https://api.z.ai/api/coding/paas/v4/models',
    keyName: 'GLM_API_KEY',
    modelName: 'GLM_MODEL',
    defaultModel: 'glm-5.3-flash',
    allowed: ['glm-5.3-flash', 'glm-5.3-flashx'],
  },
  {
    provider: 'deepseek',
    url: 'https://api.deepseek.com/v1/models',
    keyName: 'DEEPSEEK_API_KEY',
    modelName: 'DEEPSEEK_MODEL',
    defaultModel: 'deepseek-flash',
    allowed: ['deepseek-flash', 'deepseek-v4-flash', 'deepseek-v4-pro'],
  },
  {
    provider: 'elevenlabs',
    url: 'https://api.elevenlabs.io/v1/models',
    keyName: 'ELEVENLABS_API_KEY',
    modelName: 'ELEVENLABS_MODEL',
    defaultModel: 'auto',
    allowed: ['eleven_flash_v2_5', 'eleven_turbo_v2_5', 'eleven_multilingual_v2', 'scribe_v2', 'scribe_v2_realtime'],
  },
];

for (const check of checks) {
  const key = process.env[check.keyName];
  const configured = process.env[check.modelName] || check.defaultModel;
  const result = {
    provider: check.provider,
    configuredModel: check.allowed.includes(configured) || configured === 'auto' ? configured : 'other_configured_model',
    keyPresent: Boolean(key),
  };
  if (!key) {
    console.log(JSON.stringify(result));
    continue;
  }
  try {
    const response = await fetch(check.url, {
      headers: check.provider === 'elevenlabs' ? { 'xi-api-key': key } : { Authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(10000),
    });
    result.status = response.status;
    if (response.ok) {
      const data = await response.json();
      const models = Array.isArray(data) ? data : data.data || [];
      const ids = new Set(models.map((model) => model.id || model.model_id));
      result.listedModels = check.allowed.filter((id) => ids.has(id));
    }
  } catch (error) {
    result.error = error?.name === 'TimeoutError' ? 'timeout' : 'metadata_request_failed';
  }
  console.log(JSON.stringify(result));
}
