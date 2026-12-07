final _cueSportName = RegExp(
  r'\b(?:pool[\s_-]+tables?|billiards?|snooker)\b',
  caseSensitive: false,
);

bool isCueSport(String name) => _cueSportName.hasMatch(name);
