FROM python:3.12-slim
WORKDIR /app
COPY service.py gateway.py ./
COPY static ./static
RUN useradd --system app
USER app
CMD ["python", "gateway.py"]
