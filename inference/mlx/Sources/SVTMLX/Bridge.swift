import Foundation
import MLXHuggingFace
import MLXLLM
import MLXLMCommon
import Tokenizers

public typealias Emit = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<UInt8>?, Int) -> Int32

private struct Message: Decodable {
    let role: String
    let content: String
}

private enum BridgeError: Error {
    case invalidParameters, missingModel, invalidRole
}

// The host serializes every call except cancel. The async operation owns the
// model until the semaphore signals; only the cancellation slot is shared.
private final class Model: @unchecked Sendable {
    var container: ModelContainer?
    var parameters = GenerateParameters()
    var error = strdup("")
    let running = NSLock()
    var task: Task<Void, Never>?

    deinit { free(error) }

    func fail(_ problem: Error) -> Int32 {
        free(error)
        error = strdup(String(describing: problem))
        return -1
    }

    func perform(_ work: @escaping @Sendable () async throws -> Void) -> Int32 {
        let done = DispatchSemaphore(value: 0)
        free(error)
        error = nil
        running.withLock {
            task = Task.detached {
                defer { done.signal() }
                do {
                    try await work()
                    try Task.checkCancellation()
                } catch {
                    _ = self.fail(error)
                }
            }
        }
        done.wait()
        running.withLock { task = nil }
        return error == nil ? 0 : -1
    }

    func cancel() {
        let active = running.withLock { task }
        active?.cancel()
    }
}

private func model(_ raw: UnsafeMutableRawPointer) -> Model {
    Unmanaged<Model>.fromOpaque(raw).takeUnretainedValue()
}

@_cdecl("svt_abi")
public func abi() -> UInt32 { 1 }

@_cdecl("svt_info")
public func info() -> UnsafePointer<CChar> {
    let description: StaticString = "MLX Swift LM 3.33.0 · MLX Swift 0.33.0 · Metal · local safetensors · ABI 1"
    return UnsafeRawPointer(description.utf8Start).assumingMemoryBound(to: CChar.self)
}

@_cdecl("svt_create")
public func create() -> UnsafeMutableRawPointer {
    Unmanaged.passRetained(Model()).toOpaque()
}

@_cdecl("svt_load")
public func load(_ raw: UnsafeMutableRawPointer, _ path: UnsafePointer<CChar>) -> Int32 {
    let handle = model(raw)
    let directory = URL(fileURLWithPath: String(cString: path), isDirectory: true)
    return handle.perform {
        handle.container = try await LLMModelFactory.shared.loadContainer(
            from: directory, using: #huggingFaceTokenizerLoader())
    }
}

@_cdecl("svt_configure")
public func configure(_ raw: UnsafeMutableRawPointer, _ tokens: UInt32, _ temperature: Float) -> Int32 {
    let handle = model(raw)
    guard (1...32000).contains(tokens), (0...2).contains(temperature) else {
        return handle.fail(BridgeError.invalidParameters)
    }
    handle.parameters.maxTokens = Int(tokens)
    handle.parameters.temperature = temperature
    return 0
}

@_cdecl("svt_generate")
public func generate(
    _ raw: UnsafeMutableRawPointer, _ prompt: UnsafePointer<CChar>,
    _ emit: @escaping Emit, _ context: UnsafeMutableRawPointer?
) -> Int32 {
    let handle = model(raw)
    let input = Data(bytes: prompt, count: strlen(prompt))
    let address = UInt(bitPattern: context)
    return handle.perform {
        guard let container = handle.container else { throw BridgeError.missingModel }
        let messages = try JSONDecoder().decode([Message].self, from: input).map { message in
            guard let role = Chat.Message.Role(rawValue: message.role) else { throw BridgeError.invalidRole }
            return Chat.Message(role: role, content: message.content)
        }
        let session = ChatSession(
            container, generateParameters: handle.parameters,
            additionalContext: ["enable_thinking": false])
        for try await chunk in session.streamResponse(to: messages) {
            try Task.checkCancellation()
            let keepGoing = Array(chunk.utf8).withUnsafeBufferPointer {
                emit(UnsafeMutableRawPointer(bitPattern: address), $0.baseAddress, $0.count)
            }
            if keepGoing == 0 { throw CancellationError() }
        }
    }
}

@_cdecl("svt_cancel")
public func cancel(_ raw: UnsafeMutableRawPointer) { model(raw).cancel() }

@_cdecl("svt_error")
public func lastError(_ raw: UnsafeMutableRawPointer) -> UnsafePointer<CChar>? {
    UnsafePointer(model(raw).error)
}

@_cdecl("svt_unload")
public func unload(_ raw: UnsafeMutableRawPointer) { Unmanaged<Model>.fromOpaque(raw).release() }
