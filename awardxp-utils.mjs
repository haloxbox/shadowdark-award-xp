export function parseAwardCommand(message) {
  const command = message.replace(/^\/award(?:\s|$)/i, "").trimStart();
  const [, xp, rawDescription] = command.match(/^(\d+)(.*)$/) ?? [];
  const description = rawDescription?.trim();
  return { xp, description: description || undefined };
}

export function parseEnricherConfig(input) {
  const config = { _config: input, values: [] };
  const parts = input.match(/(?:[^\s"]+|"[^"]*")+/g) ?? [];

  for (const part of parts) {
    if (!part) continue;

    const equalsIndex = part.indexOf("=");
    const key = equalsIndex < 0 ? part : part.slice(0, equalsIndex);
    const value = equalsIndex < 0 ? undefined : part.slice(equalsIndex + 1);
    const valueLower = value?.toLowerCase();

    if (value === undefined) config.values.push(key.replace(/(^"|"$)/g, ""));
    else if (["true", "false"].includes(valueLower)) config[key] = valueLower === "true";
    else if (value.trim() !== "" && Number.isFinite(Number(value))) config[key] = Number(value);
    else config[key] = value.replace(/(^"|"$)/g, "");
  }

  return config;
}