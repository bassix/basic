# Supervisor of the development cycle (#1885): Python standard library only, no package is installed.
FROM python:3.13-alpine@sha256:9ef1a599f863231c3d91e941389bfdc4a2d6070557243d54df1a4e57015b960e
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
WORKDIR /app
COPY supervisor.py notify.py /app/
CMD ["python3", "/app/supervisor.py", "--loop"]
