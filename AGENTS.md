# Growica Form Automation

- Work only in this repository. Keep the app local and dependency-free on Node.js 24.
- Bind to 127.0.0.1. Use port 4176 by default and honor PORT. Never bind 4175 or stop another process to free a port.
- Use OS-assigned ports and separate SQLite databases for automated tests.
- Keep processing sequential. Only confirmed failures allow explicit retry. Preserve uncertain outcomes as Unknown.
- Keep test adapters out of the application entry point.
- Keep secrets, runtime databases and temporary data out of Git. Never execute or render user input as code.
- Run the Node and Playwright suites after behavior changes. Record browser checks and limitations accurately.
- Keep the English and Ukrainian README files aligned with the implementation. Do not publish or package a ZIP without explicit approval.
