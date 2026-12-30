export function BrandHeading({text}: {text: string}) {
  const s = String(text || '').trim();
  const match = s.match(/^(.*?)(\s*\([^)]*\))$/);
  const body = match ? match[1].trim() : s;
  const tail = match ? match[2] : '';

  const italicStyle = {
    fontFamily: "'Playfair Display', Georgia, serif",
    fontStyle: 'italic' as const,
    fontWeight: 600,
    fontSize: '1.14em',
    letterSpacing: '-0.01em',
    color: 'inherit',
  };

  // Multi-word italic phrase support (e.g. "Shop By Health Concerns")
  const healthMatch = body.match(/^(.*?)\s+(Health Concerns)$/i);
  if (healthMatch) {
    return (
      <>
        {healthMatch[1]} <em style={italicStyle}>{healthMatch[2]}</em>
        {tail}
      </>
    );
  }

  const parts = body.split(/\s+/);
  if (parts.length <= 1) {
    return (
      <>
        {body}
        {tail}
      </>
    );
  }

  const accent = parts.pop();
  const lead = parts.join(' ');
  return (
    <>
      {lead} <em style={italicStyle}>{accent}</em>
      {tail}
    </>
  );
}
