// The one reply the chat gives to questions that are not about markets or money
export const OFF_TOPIC_REPLY = "I only answer questions about stocks, finance or economy.";

// Words that show a question is about markets, money or the economy
const FINANCE = /\b(stocks?|shares?|equit(y|ies)|etfs?|funds?|bonds?|yields?|treasur(y|ies)|interest|rates?|fed|inflation|cpi|gdp|jobs report|recession|econom\w*|markets?|invest\w*|portfolios?|dividends?|earnings|revenue|profits?|valuations?|eps|ipos?|sec|filings?|prices?|trad(e|es|ing|er|ers)|crypto\w*|bitcoin|financ\w*|banks?|banking|money|currenc(y|ies)|forex|dollars?|options|hedge|tickers?|sectors?|index|nasdaq|dow|nyse|bull\w*|bear\w*|compan(y|ies)|ceo|tax(es)?|debt|loans?|mortgages?|budget\w*|savings|retire\w*|401k|ira|watchlist|13f)\b|\$[A-Za-z]{1,5}\b|s&p/i;

// Words that point to a clearly unrelated topic, like coding or restaurants
const OFF_TOPIC = /\b(code|coding|program(ming|mer)?|python|javascript|typescript|java|html|css|sql|debug\w*|compil(e|er|ing)|bug|github|leetcode|algorithms?|restaurants?|food|recipes?|cook(ing)?|dinner|lunch|breakfast|menu|pizza|sushi|burgers?|cafe|movies?|songs?|lyrics|poems?|weather|sports?|homework|dating)\b/i;

// The client adds saved memory and web excerpts after a blank line. Only check what the person typed
export function typedQuestion(content) {
  return String(content ?? "").split(/\n\n(?:Saved context from this user's earlier chats|Web search retrieved at )/)[0];
}

// True when the question is clearly about something else and mentions nothing about markets
// shortcut: a word list, not a classifier. Questions it misses are caught by the rule in the system prompt
export function isOffTopic(content) {
  const text = typedQuestion(content);
  return OFF_TOPIC.test(text) && !FINANCE.test(text);
}
