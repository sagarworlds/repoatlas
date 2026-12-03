require_relative "./concerns/auditable"

class BaseModel
  include Auditable

  def save
    validate_base
  end

  def validate_base; end
end
